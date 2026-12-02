import { randomUUID } from 'node:crypto';

import { and, eq, ilike, isNull } from 'drizzle-orm';

import type { AuthSession } from '../../auth/types';
import { createDatabaseConnection } from '../../db/client';
import { assets, authUsers, posts } from '../../db/schema';
import { loadLocalEnvironment, localDatabaseUrl } from '../../db/scripts/config';
import { PostRepository } from '../../posts/repository';
import { PostService } from '../../posts/service';
import { loadR2S3Config } from '../config';
import { rewriteLegacyVideoUrls } from '../legacy-video';
import { createR2S3Client, headS3Object } from '../s3';

async function main(): Promise<void> {
	loadLocalEnvironment();
	const source = process.env.LEGACY_MEDIA_ORIGIN;
	if (!source || !/^https?:\/\//iu.test(source)) throw new Error('Set LEGACY_MEDIA_ORIGIN to the old media origin.');
	const legacyOrigin = new URL(source).origin;
	const dryRun = process.argv.includes('--dry-run');
	const r2Config = loadR2S3Config();
	const r2 = createR2S3Client(r2Config);
	const connection = createDatabaseConnection(localDatabaseUrl(), {
		maxConnections: 2
	});

	try {
		const [videoAssets, candidates] = await Promise.all([
			connection.db
				.select({ originalName: assets.originalName, objectKey: assets.objectKey })
				.from(assets)
				.where(and(isNull(assets.deletedAt), ilike(assets.mimeType, 'video/%'))),
			connection.db
				.select({ id: posts.id, slug: posts.slug, contentMd: posts.contentMd })
				.from(posts)
				.where(and(
					isNull(posts.deletedAt),
					ilike(posts.contentMd, `%${legacyOrigin}/%`)
				))
		]);

		const plans = candidates
			.map((post) => ({
				...post,
				rewrite: rewriteLegacyVideoUrls(post.contentMd, videoAssets, r2Config.publicBaseUrl, legacyOrigin)
			}))
			.filter((post) => post.rewrite.replacements.length > 0 || post.rewrite.missingUrls.length > 0);
		const missingUrls = [...new Set(plans.flatMap((post) => post.rewrite.missingUrls))];
		if (missingUrls.length > 0) {
			throw new Error(`以下旧视频没有匹配的 R2 资源：\n${missingUrls.join('\n')}`);
		}

		const objectKeys = [...new Set(plans.flatMap((post) =>
			post.rewrite.replacements.map((replacement) =>
				new URL(replacement.to).pathname.replace(/^\//u, '')
			)
		))];
		for (const objectKey of objectKeys) {
			if (!await headS3Object(r2, r2Config, objectKey)) {
				throw new Error(`R2 对象不存在：${objectKey}`);
			}
		}

		if (plans.length === 0) {
			console.log('没有需要改写的旧视频 URL。');
			return;
		}

		for (const plan of plans) {
			for (const replacement of plan.rewrite.replacements) {
				console.log(`${dryRun ? '[dry-run] ' : ''}${plan.slug}: ${replacement.from} -> ${replacement.to}`);
			}
		}

		if (dryRun) {
			console.log(`Dry run complete: ${plans.length} 篇文章，${objectKeys.length} 个 R2 视频。`);
			return;
		}

		const [t0User] = await connection.db
			.select({
				id: authUsers.id,
				displayName: authUsers.displayName,
				authVersion: authUsers.authVersion
			})
			.from(authUsers)
			.where(and(eq(authUsers.role, 't0'), eq(authUsers.enabled, true)))
			.limit(1);
		if (!t0User) throw new Error('未找到启用中的 T0 用户，无法记录迁移审计。');

		const actor: AuthSession = {
			userId: t0User.id,
			displayName: t0User.displayName,
			role: 't0',
			authVersion: t0User.authVersion,
			sessionId: randomUUID(),
			authTokenId: randomUUID(),
			expiresAt: new Date(Date.now() + 60_000)
		};
		const service = new PostService(new PostRepository(connection.db));

		for (const plan of plans) {
			const post = await service.getById(plan.id);
			const rewrite = rewriteLegacyVideoUrls(post.contentMd, videoAssets, r2Config.publicBaseUrl, legacyOrigin);
			if (rewrite.missingUrls.length > 0) {
				throw new Error(`文章 ${post.slug} 存在未匹配的旧视频资源。`);
			}
			if (rewrite.replacements.length === 0) continue;

			await service.update(
				post.id,
				{
					title: post.title,
					slug: post.slug,
					excerpt: post.excerpt,
					category: post.category,
					tags: post.tags,
					contentMd: rewrite.markdown,
					status: post.status,
					contentVersion: post.contentVersion
				},
				actor,
				{ requestId: `legacy-video-r2-${randomUUID()}` }
			);
		}

		console.log(`Updated ${plans.length} 篇文章，改写 ${objectKeys.length} 个 R2 视频引用。`);
	} finally {
		r2.destroy();
		await connection.close();
	}
}

await main();
