import { and, eq, inArray, isNull } from 'drizzle-orm';

import type { Database } from '../db/client';
import { assets, postAssets, posts, sitePageAssets } from '../db/schema';

type DatabaseTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

const MEDIA_OBJECT_KEY_PATTERN = /\bmedia\/(?:audio|file|image|video)\/[a-f0-9]{2}\/[a-f0-9]{64}\.[a-z0-9]{1,12}\b/giu;

export function extractMediaObjectKeys(markdown: string): string[] {
	return [...new Set(markdown.match(MEDIA_OBJECT_KEY_PATTERN)?.map((value) => value.toLocaleLowerCase('en-US')) ?? [])];
}

export async function replacePostAssetReferences(
	transaction: DatabaseTransaction,
	postId: string,
	markdown: string
): Promise<void> {
	await transaction.delete(postAssets).where(eq(postAssets.postId, postId));
	const assetIds = new Set(await activeAssetIds(transaction, markdown));
	const [cover] = await transaction
		.select({ id: assets.id })
		.from(posts)
		.innerJoin(assets, eq(posts.coverAssetId, assets.id))
		.where(and(eq(posts.id, postId), isNull(assets.deletedAt)))
		.limit(1);
	if (cover) assetIds.add(cover.id);
	if (assetIds.size === 0) return;
	await transaction
		.insert(postAssets)
		.values([...assetIds].map((assetId) => ({ postId, assetId })))
		.onConflictDoNothing();
}

export async function replaceSitePageAssetReferences(
	transaction: DatabaseTransaction,
	pageKey: string,
	markdown: string
): Promise<void> {
	await transaction.delete(sitePageAssets).where(eq(sitePageAssets.pageKey, pageKey));
	const assetIds = await activeAssetIds(transaction, markdown);
	if (assetIds.length === 0) return;
	await transaction
		.insert(sitePageAssets)
		.values(assetIds.map((assetId) => ({ pageKey, assetId })))
		.onConflictDoNothing();
}

async function activeAssetIds(
	transaction: DatabaseTransaction,
	markdown: string
): Promise<string[]> {
	const objectKeys = extractMediaObjectKeys(markdown);
	if (objectKeys.length === 0) return [];
	const rows = await transaction
		.select({ id: assets.id })
		.from(assets)
		.where(and(inArray(assets.objectKey, objectKeys), isNull(assets.deletedAt)));
	return rows.map((row) => row.id);
}
