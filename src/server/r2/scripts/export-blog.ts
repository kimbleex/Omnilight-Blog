import { createHash } from 'node:crypto';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { basename, extname, resolve } from 'node:path';

import { sql } from 'drizzle-orm';
import { stringify as stringifyYaml } from 'yaml';

import { extractMediaObjectKeys } from '../../assets/references';
import { createDatabaseConnection } from '../../db/client';
import { assets, categories, postAssets, posts, postTags, tags } from '../../db/schema';
import { loadLocalEnvironment, localDatabaseUrl } from '../../db/scripts/config';
import { loadR2S3Config, objectUrl } from '../config';
import { createR2S3Client, getS3Object } from '../s3';

async function main(): Promise<void> {
	const args = process.argv.slice(2);
	if (args.includes('--help')) {
		console.log('Usage: pnpm content:export [--output PATH]');
		return;
	}
	if (args.length && (args.length !== 2 || args[0] !== '--output' || !args[1])) {
		throw new Error('Usage: pnpm content:export [--output PATH]');
	}
	const output = resolve(args[1] ?? `restored-blogs/${new Date().toISOString().replace(/[:.]/gu, '-')}`);
	loadLocalEnvironment();
	const config = loadR2S3Config();
	const connection = createDatabaseConnection(localDatabaseUrl(), { maxConnections: 1 });
	// Keep article metadata and resource associations consistent without writing to the database.
	const snapshot = await (async () => {
		try {
			return await connection.db.transaction(async (transaction) => {
				await transaction.execute(sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`);
				return {
					posts: await transaction.select().from(posts),
					assets: await transaction.select().from(assets),
					categories: await transaction.select().from(categories),
					tags: await transaction.select().from(tags),
					postTags: await transaction.select().from(postTags),
					postAssets: await transaction.select().from(postAssets)
				};
			});
		} finally {
			await connection.close();
		}
	})();
	await mkdir(resolve(output, '..'), { recursive: true });
	// Refuse existing output directories so a previous recovery cannot be overwritten.
	await mkdir(output);
	await writeFile(resolve(output, 'source-snapshot.json'), JSON.stringify(snapshot, null, 2), { flag: 'wx' });

	const client = createR2S3Client(config);
	const assetsByKey = new Map(snapshot.assets.map((asset) => [asset.objectKey, asset]));
	const assetsById = new Map(snapshot.assets.map((asset) => [asset.id, asset]));
	const categoryById = new Map(snapshot.categories.map((category) => [category.id, category.name]));
	const tagById = new Map(snapshot.tags.map((tag) => [tag.id, tag.name]));
	const downloaded = new Map<string, Promise<string>>();
	const directories = new Set<string>();
	const warnings: { post: string; resource: string; detail: string }[] = [];
	const results: { slug: string; directory: string; status: string; deleted: boolean; resources: number }[] = [];
	let copies = 0;

	try {
		for (const post of snapshot.posts.sort((a, b) => a.slug.localeCompare(b.slug))) {
			let folder = safeName(post.slug);
			const base = post.deletedAt ? '_deleted/' : '';
			if (directories.has(`${base}${folder}`.toLowerCase())) folder += `-${post.id}`;
			directories.add(`${base}${folder}`.toLowerCase());
			const directory = `${base}${folder}`;
			const postPath = resolve(output, directory);
			await mkdir(resolve(postPath, 'images'), { recursive: true });
			const keys = new Set(extractMediaObjectKeys(post.contentMd));
			// Include associations and covers even when the body does not reference them.
			for (const association of snapshot.postAssets.filter((item) => item.postId === post.id)) {
				const asset = assetsById.get(association.assetId);
				if (asset) keys.add(asset.objectKey);
			}
			const cover = post.coverAssetId ? assetsById.get(post.coverAssetId) : undefined;
			if (cover) keys.add(cover.objectKey);
			const replacements = new Map<string, string>();
			const names = new Set<string>();
			const resourceList = [...keys];

			// Limit R2 requests and copy shared resources into each independent article folder.
			for (let start = 0; start < resourceList.length; start += 4) {
				await Promise.all(resourceList.slice(start, start + 4).map(async (key) => {
					const asset = assetsByKey.get(key);
					const kind = asset?.mimeType.split('/')[0] ?? key.split('/')[1];
					const subdirectory = kind === 'image' ? 'images' : kind === 'video' ? 'videos' : 'files';
					let filename = safeName(asset?.originalName ?? basename(key));
					if (!extname(filename)) filename += extname(key);
					if (names.has(`${subdirectory}/${filename}`.toLowerCase())) {
						filename = `${basename(filename, extname(filename))}-${createHash('sha256').update(key).digest('hex').slice(0, 12)}${extname(filename)}`;
					}
					names.add(`${subdirectory}/${filename}`.toLowerCase());
					const relativePath = `${subdirectory}/${filename}`;
					const target = resolve(postPath, relativePath);
					try {
						await mkdir(resolve(postPath, subdirectory), { recursive: true });
						let download = downloaded.get(key);
						if (!download) {
							download = (async () => {
								const object = await getS3Object(client, config, key);
								if (!object) throw new Error('R2 object is missing.');
								if (asset && object.body.byteLength !== asset.byteSize) throw new Error('Byte size mismatch.');
								if (asset && createHash('sha256').update(object.body).digest('hex') !== asset.contentHash) {
									throw new Error('SHA-256 mismatch.');
								}
								await writeFile(target, object.body, { flag: 'wx' });
								return target;
							})();
							downloaded.set(key, download);
						}
						const source = await download;
						if (source !== target) await copyFile(source, target);
						// Encode filenames for Markdown destinations, including spaces and parentheses.
						replacements.set(key, `./${relativePath.split('/').map((part) =>
							encodeURIComponent(part).replace(/[!'()*]/gu, (char) =>
								`%${char.charCodeAt(0).toString(16).toUpperCase()}`
							)
						).join('/')}`);
						copies += 1;
					} catch (error) {
						warnings.push({ post: post.slug, resource: key, detail: error instanceof Error ? error.message : String(error) });
					}
				}));
			}

			let content = post.contentMd;
			for (const [key, localPath] of replacements) {
				const escaped = key.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
				content = content.replace(
					new RegExp(`(?:https?:\\/\\/[^\\s"'<>]*?\\/)?${escaped}(?:\\?[^\\s"'<>)]*)?`, 'gu'),
					() => localPath
				);
			}
			const frontmatter = {
				title: post.title,
				abbrlink: post.slug,
				slug: post.slug,
				published: post.publishedAt?.toISOString() ?? null,
				updated: post.updatedAt.toISOString(),
				created: post.createdAt.toISOString(),
				description: post.excerpt ?? '',
				category: post.categoryId ? categoryById.get(post.categoryId) ?? null : null,
				tags: snapshot.postTags.filter((item) => item.postId === post.id).map((item) => tagById.get(item.tagId)).filter(Boolean),
				draft: post.status === 'draft',
				image: cover ? replacements.get(cover.objectKey) ?? objectUrl(config.publicBaseUrl, cover.objectKey) : '',
				...(post.deletedAt ? { deleted: post.deletedAt.toISOString() } : {})
			};
			await writeFile(resolve(postPath, 'index.md'), `---\n${stringifyYaml(frontmatter)}---\n\n${content}`, { flag: 'wx' });
			results.push({ slug: post.slug, directory, status: post.status, deleted: Boolean(post.deletedAt), resources: replacements.size });
			console.log(`Exported ${results.length}/${snapshot.posts.length}: ${directory} (${replacements.size} resources)`);
		}
	} finally {
		client.destroy();
		await writeFile(resolve(output, 'export-report.json'), JSON.stringify({
			generatedAt: new Date().toISOString(),
			output,
			posts: results,
			uniqueResources: downloaded.size,
			resourceCopies: copies,
			warnings
		}, null, 2), { flag: 'wx' });
	}
	console.log(`Export: ${results.length} posts, ${copies} resource copies, ${warnings.length} warnings.\nOutput: ${output}`);
	if (warnings.length) process.exitCode = 1;
}

function safeName(value: string): string {
	const name = value.normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f]/gu, '_').replace(/^[. ]+|[. ]+$/gu, '').slice(0, 160);
	return name && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(name) ? name : `_${name || 'untitled'}`;
}

main().catch((error: unknown) => {
	console.error(error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
});
