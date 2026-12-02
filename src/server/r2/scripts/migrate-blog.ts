import { createHash } from 'node:crypto';
import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, relative, resolve, sep } from 'node:path';

import { eq, isNull } from 'drizzle-orm';
import { parse as parseYaml } from 'yaml';

import { renderMarkdown } from '../../markdown/render';
import { replacePostAssetReferences } from '../../assets/references';
import { createDatabaseConnection, type Database } from '../../db/client';
import {
	assets,
	categories,
	postPublications,
	postPublicationTags,
	posts,
	postTags,
	tags
} from '../../db/schema';
import { loadLocalEnvironment, localDatabaseUrl } from '../../db/scripts/config';
import { slugify } from '../../posts/service';
import { loadR2S3Config, objectUrl } from '../config';
import {
	assertBucketAccess,
	createR2S3Client,
	headS3Object,
	putS3Object
} from '../s3';

const DEFAULT_SOURCE = resolve('../old-blog/src/content/posts');
const DEFAULT_REPORT = resolve('migration-report.json');
const MEDIA_CACHE_CONTROL = 'public, max-age=31536000, immutable';

interface CliOptions {
	source: string;
	report: string;
	dryRun: boolean;
	limit?: number;
}

interface LegacyFrontmatter {
	title?: unknown;
	abbrlink?: unknown;
	category?: unknown;
	tags?: unknown;
	published?: unknown;
	draft?: unknown;
	description?: unknown;
	image?: unknown;
}

interface LegacyPost {
	sourcePath: string;
	directory: string;
	frontmatter: LegacyFrontmatter;
	title: string;
	slug: string;
	category: string | null;
	tags: string[];
	status: 'draft' | 'published';
	publishedAt: Date | null;
	excerpt: string | null;
	contentMd: string;
	media: LocalAsset[];
	coverPath: string | null;
	warnings: Warning[];
}

interface LocalAsset {
	absolutePath: string;
	relativePath: string;
	originalName: string;
	extension: string;
	mimeType: string;
	contentHash: string;
	byteSize: number;
	body: Uint8Array;
}

interface PlannedAsset extends LocalAsset {
	objectKey: string;
	publicUrl: string;
	assetId?: string;
}

interface Warning {
	post?: string;
	path?: string;
	kind: 'missing-resource' | 'external-resource' | 'dangerous-html' | 'invalid-frontmatter' | 'slug-conflict' | 'database' | 'other';
	detail: string;
}

interface MigrationReport {
	generatedAt: string;
	source: string;
	dryRun: boolean;
	postsFound: number;
	postsMigrated: number;
	postsSkipped: number;
	assetsFound: number;
	assetsUploaded: number;
	assetsReused: number;
	warnings: Warning[];
}

interface ExistingAsset {
	id: string;
	objectKey: string;
	contentHash: string;
}

async function main(): Promise<void> {
	loadLocalEnvironment();
	const options = parseOptions(process.argv.slice(2));
	const report: MigrationReport = {
		generatedAt: new Date().toISOString(),
		source: options.source,
		dryRun: options.dryRun,
		postsFound: 0,
		postsMigrated: 0,
		postsSkipped: 0,
		assetsFound: 0,
		assetsUploaded: 0,
		assetsReused: 0,
		warnings: []
	};

	const posts = await collectPosts(options.source, report.warnings);
	report.postsFound = posts.length;
	const selectedPosts = options.limit ? posts.slice(0, options.limit) : posts;
	if (options.limit) report.postsFound = selectedPosts.length;

	const duplicateSlugs = findDuplicateSlugs(selectedPosts);
	for (const post of selectedPosts) {
		if (duplicateSlugs.has(post.slug)) {
			const warning = {
				post: post.sourcePath,
				kind: 'slug-conflict' as const,
				detail: `Slug "${post.slug}" 在迁移源中重复。`
			};
			post.warnings.push(warning);
		}
	}

	const databaseUrl = process.env.DATABASE_PASSWORD ? localDatabaseUrl() : undefined;
	let connection: ReturnType<typeof createDatabaseConnection> | undefined;
	let client: ReturnType<typeof createR2S3Client> | undefined;
	let r2Config: ReturnType<typeof loadR2S3Config> | undefined;
	let failure: unknown;

	try {
		const existingSlugs = databaseUrl ? await loadExistingSlugs(databaseUrl) : new Set<string>();
		if (!databaseUrl) {
			const warning = {
				kind: 'database' as const,
				detail: '未配置 DATABASE_PASSWORD，dry-run 仅执行文件和 frontmatter 检查。'
			};
			report.warnings.push(warning);
		}

		if (!options.dryRun) {
			if (!databaseUrl) throw new Error('Database configuration and DATABASE_PASSWORD are required for a real migration.');
			connection = createDatabaseConnection(databaseUrl, { maxConnections: 2 });
			r2Config = loadR2S3Config();
			client = createR2S3Client(r2Config);
			await assertBucketAccess(client, r2Config.bucketName);
		}

		const existingAssets = databaseUrl ? await loadExistingAssets(databaseUrl) : new Map<string, ExistingAsset>();
		const seenHashes = new Map(existingAssets);
		for (const post of selectedPosts) {
			if (duplicateSlugs.has(post.slug) || existingSlugs.has(post.slug)) {
				report.postsSkipped += 1;
				if (existingSlugs.has(post.slug) && !duplicateSlugs.has(post.slug)) {
					const warning = {
						post: post.sourcePath,
						kind: 'slug-conflict' as const,
						detail: `数据库中已存在 Slug "${post.slug}"，为保证可重复执行已跳过。`
					};
					report.warnings.push(warning);
				}
				continue;
			}

			report.assetsFound += post.media.length;
			const plannedAssets = planAssets(post, r2Config, seenHashes);
			for (const asset of plannedAssets) {
				if (asset.assetId) {
					report.assetsReused += 1;
					continue;
				}
				if (options.dryRun) continue;
				if (!client || !r2Config || !connection) throw new Error('Migration runtime is not initialized.');
				const existingObject = await headS3Object(client, r2Config, asset.objectKey);
				if (!existingObject) {
					await putS3Object(client, r2Config, asset.objectKey, asset.body, {
						contentType: asset.mimeType,
						cacheControl: MEDIA_CACHE_CONTROL,
						metadata: { contentHash: asset.contentHash, originalName: encodeURIComponent(asset.originalName) }
					});
					report.assetsUploaded += 1;
				} else {
					report.assetsReused += 1;
				}
			}

			const rewrittenMarkdown = rewriteLocalReferences(post, plannedAssets, r2Config?.publicBaseUrl);
			if (options.dryRun) continue;
			if (!connection) throw new Error('Database connection is not initialized.');
			await insertPost(connection.db, post, plannedAssets, rewrittenMarkdown);
			report.postsMigrated += 1;
			existingSlugs.add(post.slug);
		}
	} catch (error: unknown) {
		failure = error;
		report.warnings.push({
			kind: 'other',
			detail: `迁移中止：${error instanceof Error ? error.message : String(error)}`
		});
	} finally {
		client?.destroy();
		if (connection) await connection.close();
	}

	for (const post of selectedPosts) report.warnings.push(...post.warnings);
	await writeFile(options.report, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
	if (failure) throw failure;
	printSummary(report, options.report);
}

async function collectPosts(source: string, reportWarnings: Warning[]): Promise<LegacyPost[]> {
	const sourceDirectory = resolve(source);
	const files = (await findFiles(sourceDirectory)).filter((file) => /\.(?:md|mdx)$/iu.test(file));
	const posts: LegacyPost[] = [];

	for (const sourcePath of files.sort()) {
		const raw = await readFile(sourcePath, 'utf8');
		const parsed = parseFrontmatter(raw, sourcePath, reportWarnings);
		if (!parsed) continue;
		const directory = dirname(sourcePath);
		const frontmatter = parsed.data;
		const title = textValue(frontmatter.title) || basename(directory);
		const slugSource = textValue(frontmatter.abbrlink) || basename(directory).replace(/^\d{4}-\d{2}-\d{2}-/u, '');
		const slug = slugify(slugSource);
		const warnings: Warning[] = [];
		if (!slug) {
			warnings.push({ post: sourcePath, kind: 'invalid-frontmatter', detail: '无法生成有效 Slug。' });
			continue;
		}
		if (!textValue(frontmatter.title)) {
			warnings.push({ post: sourcePath, kind: 'invalid-frontmatter', detail: '缺少 title，已使用目录名。' });
		}

		const status = booleanValue(frontmatter.draft) ? 'draft' : 'published';
		const publishedAt = dateValue(frontmatter.published);
		if (status === 'published' && !publishedAt) {
			warnings.push({ post: sourcePath, kind: 'invalid-frontmatter', detail: 'published 文章缺少有效 published 日期，已按当前时间写入。' });
		}
		const excerpt = textValue(frontmatter.description)?.slice(0, 500) || null;
		const contentMd = parsed.content;
		const media = await collectMedia(directory, sourcePath);
		const referencePaths = collectLocalReferences(contentMd, frontmatter.image);
		const mediaByPath = new Map(media.map((asset) => [resolve(asset.absolutePath), asset]));
		for (const reference of referencePaths.local) {
			const resolvedPath = resolve(directory, reference);
			if (!mediaByPath.has(resolvedPath)) {
				warnings.push({ post: sourcePath, path: reference, kind: 'missing-resource', detail: `本地资源不存在或不是可迁移媒体：${reference}` });
			}
		}
		for (const external of referencePaths.external) {
			warnings.push({ post: sourcePath, path: external, kind: 'external-resource', detail: '保留外部资源链接，未下载。' });
		}
		if (/<\s*(?:script|iframe|style)\b|\bon\w+\s*=/iu.test(contentMd)) {
			warnings.push({ post: sourcePath, kind: 'dangerous-html', detail: '内容包含 script、iframe、style 或事件属性；仅直接指向媒体文件的 iframe 会转换，其余内容会被清理。' });
		}

		const coverPath = resolveCoverPath(directory, frontmatter.image, media);
		posts.push({
			sourcePath,
			directory,
			frontmatter,
			title: title.slice(0, 180),
			slug,
			category: textValue(frontmatter.category) || null,
			tags: stringArray(frontmatter.tags),
			status,
			publishedAt: publishedAt ?? (status === 'published' ? new Date() : null),
			excerpt,
			contentMd,
			media,
			coverPath,
			warnings
		});
	}

	return posts;
}

function parseFrontmatter(raw: string, sourcePath: string, reportWarnings: Warning[]): { data: LegacyFrontmatter; content: string } | null {
	const match = raw.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/u);
	if (!match) {
		reportWarnings.push({ post: sourcePath, kind: 'invalid-frontmatter', detail: '缺少有效 YAML frontmatter，已跳过。' });
		return null;
	}
	try {
		const data = (parseYaml(match[1]) ?? {}) as LegacyFrontmatter;
		return { data, content: raw.slice(match[0].length).replace(/^\r?\n/u, '') };
	} catch (error) {
		reportWarnings.push({ post: sourcePath, kind: 'invalid-frontmatter', detail: error instanceof Error ? error.message : String(error) });
		return null;
	}
}

async function collectMedia(directory: string, markdownPath: string): Promise<LocalAsset[]> {
	const files = await findFiles(directory);
	const result: LocalAsset[] = [];
	for (const absolutePath of files.sort()) {
		if (absolutePath === markdownPath || /\.(?:md|mdx)$/iu.test(absolutePath)) continue;
		const fileStat = await stat(absolutePath);
		if (!fileStat.isFile()) continue;
		const body = await readFile(absolutePath);
		const extension = extname(absolutePath).replace(/^\./u, '').toLowerCase() || 'bin';
		result.push({
			absolutePath,
			relativePath: relative(directory, absolutePath).split(sep).join('/'),
			originalName: basename(absolutePath),
			extension,
			mimeType: mimeTypeFor(extension),
			contentHash: createHash('sha256').update(body).digest('hex'),
			byteSize: body.byteLength,
			body
		});
	}
	return result;
}

function planAssets(post: LegacyPost, config: ReturnType<typeof loadR2S3Config> | undefined, seenHashes: Map<string, ExistingAsset>): PlannedAsset[] {
	const planned: PlannedAsset[] = [];
	for (const asset of post.media) {
		const existing = seenHashes.get(asset.contentHash);
		const objectKey = existing?.objectKey ?? `media/${kindForMime(asset.mimeType)}/${asset.contentHash.slice(0, 2)}/${asset.contentHash}.${asset.extension}`;
		const plannedAsset: PlannedAsset = {
			...asset,
			objectKey,
			publicUrl: config ? objectUrl(config.publicBaseUrl, objectKey) : objectKey,
			assetId: existing?.id
		};
		planned.push(plannedAsset);
		if (!existing) seenHashes.set(asset.contentHash, { id: '', objectKey, contentHash: asset.contentHash });
	}
	return planned;
}

function rewriteLocalReferences(post: LegacyPost, assetsForPost: PlannedAsset[], publicBaseUrl?: string): string {
	const byAbsolutePath = new Map(assetsForPost.map((asset) => [resolve(post.directory, asset.relativePath), publicBaseUrl ? objectUrl(publicBaseUrl, asset.objectKey) : asset.objectKey]));
	const referencePattern = /(!?\[[^\]]*\]\()(<[^>]+>|[^)\s]+)(\s+(?:["'][^"']*["']|[^)]*))?(\))/gu;
	let content = post.contentMd.replace(referencePattern, (full, prefix: string, target: string, suffix: string | undefined, close: string) => {
		const path = cleanReference(target);
		const localPath = resolve(post.directory, path);
		const replacement = byAbsolutePath.get(localPath);
		return replacement ? `${prefix}${replacement}${suffix ?? ''}${close}` : full;
	});
	content = content.replace(/(<(?:img|video|audio|source|iframe)\b[^>]*\b(?:src|poster)=\s*["'])([^"']+)(["'])/giu, (full, prefix: string, target: string, close: string) => {
		const replacement = byAbsolutePath.get(resolve(post.directory, cleanReference(target)));
		return replacement ? `${prefix}${replacement}${close}` : full;
	});
	content = content.replace(
		/(\{%\s*(?:video|audio)\s+)(?:"([^"]+)"|'([^']+)'|([^\s%]+))([\s\S]*?%\})/giu,
		(full, prefix: string, doubleQuoted: string | undefined, singleQuoted: string | undefined, bare: string | undefined, suffix: string) => {
			const target = doubleQuoted ?? singleQuoted ?? bare ?? '';
			const replacement = byAbsolutePath.get(resolve(post.directory, cleanReference(target)));
			if (!replacement) return full;
			const rewritten = doubleQuoted !== undefined
				? `"${replacement}"`
				: singleQuoted !== undefined ? `'${replacement}'` : replacement;
			return `${prefix}${rewritten}${suffix}`;
		}
	);
	return content;
}

async function insertPost(database: Database, post: LegacyPost, plannedAssets: PlannedAsset[], contentMd: string): Promise<void> {
	const rendered = await renderMarkdown(contentMd, { highlightCode: post.status === 'published' });
	await database.transaction(async (transaction) => {
		const assetIds = new Map<string, string>();
		for (const asset of plannedAssets) {
			if (asset.assetId) {
				assetIds.set(resolve(post.directory, asset.relativePath), asset.assetId);
				continue;
			}
			const [created] = await transaction
				.insert(assets)
				.values({
					objectKey: asset.objectKey,
					originalName: asset.originalName,
					mimeType: asset.mimeType,
					byteSize: asset.byteSize,
					contentHash: asset.contentHash
				})
				.onConflictDoNothing({ target: assets.objectKey })
				.returning({ id: assets.id });
			const assetId = created?.id ?? (await transaction.select({ id: assets.id }).from(assets).where(eq(assets.objectKey, asset.objectKey)).limit(1))[0]?.id;
			if (!assetId) throw new Error(`无法写入资源记录：${asset.objectKey}`);
			assetIds.set(resolve(post.directory, asset.relativePath), assetId);
			asset.assetId = assetId;
		}

		const categoryId = await resolveCategory(transaction, post.category);
		const coverAssetId = post.coverPath ? assetIds.get(resolve(post.directory, post.coverPath)) ?? null : null;
		const [createdPost] = await transaction
			.insert(posts)
			.values({
				title: post.title,
				slug: post.slug,
				excerpt: post.excerpt,
				coverAssetId,
				categoryId,
				status: post.status,
				contentMd,
				contentHtml: rendered.html,
				toc: rendered.toc,
				publishedAt: post.publishedAt,
				indexingStatus: post.status === 'published' ? 'pending' : 'ready'
			})
			.returning({ id: posts.id, contentVersion: posts.contentVersion });
		if (!createdPost) throw new Error(`无法写入文章：${post.slug}`);

		const tagIds: string[] = [];
		for (const name of post.tags) {
			const tagSlug = slugify(name);
			if (!tagSlug) continue;
			const [tag] = await transaction
				.insert(tags)
				.values({ name, slug: tagSlug })
				.onConflictDoUpdate({ target: tags.slug, set: { name, updatedAt: new Date() } })
				.returning({ id: tags.id });
			if (tag) tagIds.push(tag.id);
		}
		if (tagIds.length) {
			await transaction.insert(postTags).values(tagIds.map((tagId) => ({ postId: createdPost.id, tagId })));
		}
		if (post.status === 'published' && post.publishedAt) {
			await transaction.insert(postPublications).values({
				postId: createdPost.id,
				postVersion: createdPost.contentVersion,
				slug: post.slug,
				title: post.title,
				excerpt: post.excerpt,
				categoryId,
				contentMd,
				contentHtml: rendered.html,
				toc: rendered.toc,
				publishedAt: post.publishedAt
			});
			if (tagIds.length) {
				await transaction.insert(postPublicationTags).values(
					tagIds.map((tagId) => ({ postId: createdPost.id, tagId }))
				);
			}
		}
		await replacePostAssetReferences(transaction, createdPost.id, contentMd);
	});
}

async function resolveCategory(transaction: Parameters<Parameters<Database['transaction']>[0]>[0], name: string | null): Promise<string | null> {
	if (!name) return null;
	const categorySlug = slugify(name);
	if (!categorySlug) return null;
	const [category] = await transaction
		.insert(categories)
		.values({ name, slug: categorySlug })
		.onConflictDoUpdate({ target: categories.slug, set: { name, updatedAt: new Date() } })
		.returning({ id: categories.id });
	return category?.id ?? null;
}

async function loadExistingSlugs(databaseUrl: string): Promise<Set<string>> {
	const connection = createDatabaseConnection(databaseUrl, { maxConnections: 1 });
	try {
		const rows = await connection.db.select({ slug: posts.slug }).from(posts);
		return new Set(rows.map((row) => row.slug));
	} finally {
		await connection.close();
	}
}

async function loadExistingAssets(databaseUrl: string): Promise<Map<string, ExistingAsset>> {
	const connection = createDatabaseConnection(databaseUrl, { maxConnections: 1 });
	try {
		const rows = await connection.db.select({ id: assets.id, objectKey: assets.objectKey, contentHash: assets.contentHash }).from(assets).where(isNull(assets.deletedAt));
		return new Map(rows.map((row) => [row.contentHash, row]));
	} finally {
		await connection.close();
	}
}

async function findFiles(directory: string): Promise<string[]> {
	const entries = await readdir(directory, { withFileTypes: true });
	const files: string[] = [];
	for (const entry of entries) {
		const absolutePath = resolve(directory, entry.name);
		if (entry.isDirectory()) files.push(...(await findFiles(absolutePath)));
		else if (entry.isFile()) files.push(absolutePath);
	}
	return files;
}

function collectLocalReferences(content: string, frontmatterImage: unknown): { local: string[]; external: string[] } {
	const local: string[] = [];
	const external: string[] = [];
	const refs: string[] = [];
	if (typeof frontmatterImage === 'string') refs.push(frontmatterImage);
	const markdownPattern = /!\[[^\]]*\]\((<[^>]+>|[^)\s]+)/gu;
	for (const match of content.matchAll(markdownPattern)) refs.push(match[1]);
	const htmlPattern = /<(?:img|video|audio|source|iframe)\b[^>]*\b(?:src|poster)=\s*["']([^"']+)["']/giu;
	for (const match of content.matchAll(htmlPattern)) refs.push(match[1]);
	const liquidMediaPattern = /\{%\s*(?:video|audio)\s+(?:"([^"]+)"|'([^']+)'|([^\s%]+))[\s\S]*?%\}/giu;
	for (const match of content.matchAll(liquidMediaPattern)) refs.push(match[1] ?? match[2] ?? match[3]);
	for (const raw of refs) {
		const reference = cleanReference(raw);
		if (!reference || reference.startsWith('#') || reference.startsWith('data:')) continue;
		if (/^https?:\/\//iu.test(reference)) external.push(reference);
		else if (!reference.startsWith('/')) local.push(reference);
	}
	return { local: [...new Set(local)], external: [...new Set(external)] };
}

function resolveCoverPath(directory: string, image: unknown, media: LocalAsset[]): string | null {
	if (typeof image === 'string' && image.trim() && !/^https?:\/\//iu.test(image)) {
		const candidate = cleanReference(image);
		if (media.some((asset) => resolve(asset.absolutePath) === resolve(directory, candidate))) return candidate;
	}
	const cover = media.find((asset) => /^cover\.[^.]+$/iu.test(asset.originalName));
	return cover?.relativePath ?? null;
}

function findDuplicateSlugs(posts: LegacyPost[]): Set<string> {
	const counts = new Map<string, number>();
	for (const post of posts) counts.set(post.slug, (counts.get(post.slug) ?? 0) + 1);
	return new Set([...counts].filter(([, count]) => count > 1).map(([slug]) => slug));
}

function cleanReference(value: string): string {
	const cleaned = value.replace(/^<|>$/gu, '').split(/[?#]/u, 1)[0].trim();
	try {
		return decodeURIComponent(cleaned);
	} catch {
		return cleaned;
	}
}

function textValue(value: unknown): string | null {
	return typeof value === 'string' || typeof value === 'number' ? String(value).trim() || null : null;
}

function booleanValue(value: unknown): boolean {
	return value === true || value === 'true' || value === 1;
}

function dateValue(value: unknown): Date | null {
	if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
	if (typeof value !== 'string' && typeof value !== 'number') return null;
	const date = new Date(value);
	return Number.isNaN(date.getTime()) ? null : date;
}

function stringArray(value: unknown): string[] {
	const values = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
	return [...new Set(values.map((item) => textValue(item)).filter((item): item is string => Boolean(item)))];
}

function kindForMime(mimeType: string): 'image' | 'video' | 'audio' | 'file' {
	if (mimeType.startsWith('image/')) return 'image';
	if (mimeType.startsWith('video/')) return 'video';
	if (mimeType.startsWith('audio/')) return 'audio';
	return 'file';
}

function mimeTypeFor(extension: string): string {
	const types: Record<string, string> = {
		avif: 'image/avif',
		gif: 'image/gif',
		jpeg: 'image/jpeg',
		jpg: 'image/jpeg',
		png: 'image/png',
		svg: 'image/svg+xml',
		webp: 'image/webp',
		bmp: 'image/bmp',
		mp4: 'video/mp4',
		m4v: 'video/x-m4v',
		mov: 'video/quicktime',
		webm: 'video/webm',
		ogv: 'video/ogg',
		mp3: 'audio/mpeg',
		m4a: 'audio/mp4',
		aac: 'audio/aac',
		flac: 'audio/flac',
		oga: 'audio/ogg',
		ogg: 'audio/ogg',
		wav: 'audio/wav',
		pdf: 'application/pdf',
		zip: 'application/zip',
		json: 'application/json',
		txt: 'text/plain; charset=utf-8'
	};
	return types[extension] ?? 'application/octet-stream';
}

function parseOptions(args: string[]): CliOptions {
	let source = DEFAULT_SOURCE;
	let report = DEFAULT_REPORT;
	let dryRun = false;
	let limit: number | undefined;
	for (let index = 0; index < args.length; index += 1) {
		const arg = args[index];
		if (arg === '--dry-run') dryRun = true;
		else if (arg === '--source') source = resolve(args[++index] ?? '');
		else if (arg === '--report') report = resolve(args[++index] ?? '');
		else if (arg === '--limit') {
			const value = Number(args[++index]);
			if (!Number.isInteger(value) || value < 1) throw new Error('--limit 必须是正整数。');
			limit = value;
		} else if (arg === '--help' || arg === '-h') {
			console.log('Usage: pnpm content:migrate [--dry-run] [--source PATH] [--report PATH] [--limit N]');
			process.exit(0);
		} else {
			throw new Error(`未知参数：${arg}`);
		}
	}
	return { source, report, dryRun, limit };
}

function printSummary(report: MigrationReport, reportPath: string): void {
	console.log(`Migration ${report.dryRun ? 'dry-run' : 'completed'}:`);
	console.log(`  Posts: ${report.postsFound} found, ${report.postsMigrated} migrated, ${report.postsSkipped} skipped`);
	console.log(`  Assets: ${report.assetsFound} found, ${report.assetsUploaded} uploaded, ${report.assetsReused} reused`);
	console.log(`  Warnings: ${report.warnings.length}`);
	console.log(`  Report: ${reportPath}`);
}

main().catch((error: unknown) => {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
});
