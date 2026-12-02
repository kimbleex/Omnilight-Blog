import { and, count, desc, eq, exists, ilike, inArray, isNull, not, or, sql, type SQL } from 'drizzle-orm';

import { ConflictError, NotFoundError } from '../auth/errors';
import type { Database } from '../db/client';
import {
	assets,
	auditLogs,
	friendLinks,
	postAssets,
	posts,
	siteConfigs,
	sitePageAssets,
	sitePages
} from '../db/schema';
import type { AssetListQuery } from './contracts';
import type { AssetListResult, AssetReference } from './types';

export interface AssetRecord {
	id: string;
	objectKey: string;
	originalName: string;
	mimeType: string;
	byteSize: number;
	contentHash: string;
}

export interface NewAssetRecord {
	objectKey: string;
	originalName: string;
	mimeType: string;
	byteSize: number;
	contentHash: string;
}

export interface AssetMutationActor {
	userId: string;
	requestId?: string;
}

interface ManagedAssetRecord extends AssetRecord {
	createdAt: Date;
	references: AssetReference[];
}

const selection = {
	id: assets.id,
	objectKey: assets.objectKey,
	originalName: assets.originalName,
	mimeType: assets.mimeType,
	byteSize: assets.byteSize,
	contentHash: assets.contentHash
};

const managedSelection = {
	...selection,
	createdAt: assets.createdAt
};

export class AssetRepository {
	constructor(private readonly database: Database) {}

	async list(input: AssetListQuery): Promise<Omit<AssetListResult, 'items'> & { items: ManagedAssetRecord[] }> {
		const hasReference = assetHasReference(this.database);
		const filters: SQL[] = [isNull(assets.deletedAt)];
		if (input.query) {
			const pattern = `%${input.query.replace(/[\\%_]/gu, '\\$&')}%`;
			filters.push(or(
				ilike(assets.originalName, pattern),
				ilike(assets.objectKey, pattern),
				ilike(assets.mimeType, pattern)
			)!);
		}
		if (input.kind !== 'all') filters.push(ilike(assets.objectKey, `media/${input.kind}/%`));
		if (input.binding === 'bound') filters.push(hasReference);
		if (input.binding === 'unbound') filters.push(not(hasReference));

		const where = and(...filters);
		const offset = (input.page - 1) * input.pageSize;
		const rows = await this.database
			.select(managedSelection)
			.from(assets)
			.where(where)
			.orderBy(desc(assets.createdAt), desc(assets.id))
			.limit(input.pageSize)
			.offset(offset);
		const [totalRows, summaryRows] = await Promise.all([
			this.database.select({ value: count() }).from(assets).where(where),
			this.database
				.select({
					total: count(),
					unbound: sql<number>`sum(case when ${assetHasReference(this.database)} then 0 else 1 end)`.mapWith(Number),
					totalBytes: sql<number>`coalesce(sum(${assets.byteSize}), 0)`.mapWith(Number)
				})
				.from(assets)
				.where(isNull(assets.deletedAt))
		]);
		const references = await this.referencesForAssets(rows.map((row) => row.id));
		const total = Number(totalRows[0]?.value ?? 0);

		return {
			items: rows.map((row) => ({ ...row, references: references.get(row.id) ?? [] })),
			total,
			page: input.page,
			pageSize: input.pageSize,
			totalPages: Math.max(1, Math.ceil(total / input.pageSize)),
			summary: {
				total: Number(summaryRows[0]?.total ?? 0),
				unbound: summaryRows[0]?.unbound ?? 0,
				totalBytes: summaryRows[0]?.totalBytes ?? 0
			}
		};
	}

	async findActiveByHash(contentHash: string): Promise<AssetRecord | null> {
		const [asset] = await this.database
			.select(selection)
			.from(assets)
			.where(and(eq(assets.contentHash, contentHash), isNull(assets.deletedAt)))
			.limit(1);
		return asset ?? null;
	}

	async register(
		input: NewAssetRecord,
		actor: AssetMutationActor
	): Promise<{ asset: AssetRecord; reused: boolean }> {
		return this.database.transaction(async (transaction) => {
			const [existing] = await transaction
				.select(selection)
				.from(assets)
				.where(and(eq(assets.contentHash, input.contentHash), isNull(assets.deletedAt)))
				.limit(1);

			let asset = existing;
			let reused = Boolean(existing);
			if (!asset) {
				const [created] = await transaction
					.insert(assets)
					.values(input)
					.onConflictDoNothing({ target: assets.objectKey })
					.returning(selection);
				asset = created;

				if (!asset) {
					[asset] = await transaction
						.select(selection)
						.from(assets)
						.where(and(
							or(eq(assets.objectKey, input.objectKey), eq(assets.contentHash, input.contentHash)),
							isNull(assets.deletedAt)
						))
						.limit(1);
					reused = true;
				}

				if (!asset) {
					const [deleted] = await transaction
						.select({ id: assets.id })
						.from(assets)
						.where(or(eq(assets.objectKey, input.objectKey), eq(assets.contentHash, input.contentHash)))
						.limit(1);
					if (deleted) {
						[asset] = await transaction
							.update(assets)
							.set({
								...input,
								deletedAt: null
							})
							.where(eq(assets.id, deleted.id))
							.returning(selection);
						reused = true;
					}
				}
			}

			if (!asset) throw new Error('Failed to register the uploaded asset.');
			await transaction.insert(auditLogs).values({
				actorUserId: actor.userId,
				action: reused ? 'asset.reused' : 'asset.uploaded',
				entityType: 'asset',
				entityId: asset.id,
				requestId: actor.requestId,
				metadata: {
					objectKey: asset.objectKey,
					contentHash: asset.contentHash,
					byteSize: asset.byteSize
				}
			});

			return { asset, reused };
		});
	}

	async markUnreferencedDeleted(
		assetId: string,
		actor: AssetMutationActor
	): Promise<AssetRecord> {
		return this.database.transaction(async (transaction) => {
			const [asset] = await transaction
				.select(selection)
				.from(assets)
				.where(and(eq(assets.id, assetId), isNull(assets.deletedAt)))
				.for('update')
				.limit(1);
			if (!asset) throw new NotFoundError('资源不存在。');

			const [postReference] = await transaction
				.select({ value: count() })
				.from(postAssets)
				.innerJoin(posts, eq(postAssets.postId, posts.id))
				.where(and(eq(postAssets.assetId, assetId), isNull(posts.deletedAt)));
			const [pageReference] = await transaction
				.select({ value: count() })
				.from(sitePageAssets)
				.where(eq(sitePageAssets.assetId, assetId));
			const [friendReference] = await transaction
				.select({ value: count() })
				.from(friendLinks)
				.where(eq(friendLinks.avatarAssetId, assetId));
			const [siteConfigReference] = await transaction
				.select({ value: count() })
				.from(siteConfigs)
				.where(or(eq(siteConfigs.avatarAssetId, assetId), eq(siteConfigs.backgroundAssetId, assetId)));
			if (
				Number(postReference?.value ?? 0) +
				Number(pageReference?.value ?? 0) +
				Number(friendReference?.value ?? 0) +
				Number(siteConfigReference?.value ?? 0) > 0
			) {
				throw new ConflictError('资源仍被文章、页面、友链或站点配置引用，不能直接删除。');
			}

			await transaction.update(assets).set({ deletedAt: new Date() }).where(eq(assets.id, assetId));
			await transaction.insert(auditLogs).values({
				actorUserId: actor.userId,
				action: 'asset.delete_started',
				entityType: 'asset',
				entityId: asset.id,
				requestId: actor.requestId,
				metadata: { objectKey: asset.objectKey }
			});
			return asset;
		});
	}

	async finishDeletion(asset: AssetRecord, actor: AssetMutationActor): Promise<void> {
		await this.database.insert(auditLogs).values({
			actorUserId: actor.userId,
			action: 'asset.deleted',
			entityType: 'asset',
			entityId: asset.id,
			requestId: actor.requestId,
			metadata: { objectKey: asset.objectKey, byteSize: asset.byteSize }
		});
	}

	async restoreDeletion(asset: AssetRecord, actor: AssetMutationActor, reason: string): Promise<void> {
		await this.database.transaction(async (transaction) => {
			await transaction.update(assets).set({ deletedAt: null }).where(eq(assets.id, asset.id));
			await transaction.insert(auditLogs).values({
				actorUserId: actor.userId,
				action: 'asset.delete_failed',
				entityType: 'asset',
				entityId: asset.id,
				requestId: actor.requestId,
				metadata: { objectKey: asset.objectKey, reason: reason.slice(0, 500) }
			});
		});
	}

	private async referencesForAssets(assetIds: string[]): Promise<Map<string, AssetReference[]>> {
		const result = new Map<string, AssetReference[]>();
		if (assetIds.length === 0) return result;
		const postRows = await this.database
			.select({
				assetId: postAssets.assetId,
				id: posts.id,
				title: posts.title,
				status: posts.status
			})
			.from(postAssets)
			.innerJoin(posts, eq(postAssets.postId, posts.id))
			.where(and(inArray(postAssets.assetId, assetIds), isNull(posts.deletedAt)))
			.orderBy(posts.title);
		const pageRows = await this.database
			.select({ assetId: sitePageAssets.assetId, pageKey: sitePages.pageKey })
			.from(sitePageAssets)
			.innerJoin(sitePages, eq(sitePageAssets.pageKey, sitePages.pageKey))
			.where(inArray(sitePageAssets.assetId, assetIds))
			.orderBy(sitePages.pageKey);
		const friendRows = await this.database
			.select({ assetId: friendLinks.avatarAssetId, id: friendLinks.id, title: friendLinks.title })
			.from(friendLinks)
			.where(inArray(friendLinks.avatarAssetId, assetIds))
			.orderBy(friendLinks.title);
		const siteConfigRows = await this.database
			.select({ assetId: siteConfigs.avatarAssetId })
			.from(siteConfigs)
			.where(inArray(siteConfigs.avatarAssetId, assetIds));
		const backgroundRows = await this.database
			.select({ assetId: siteConfigs.backgroundAssetId })
			.from(siteConfigs)
			.where(inArray(siteConfigs.backgroundAssetId, assetIds));

		for (const row of postRows) {
			appendReference(result, row.assetId, {
				type: 'post',
				id: row.id,
				title: row.title,
				href: `/admin/posts/${row.id}`,
				status: row.status
			});
		}
		for (const row of pageRows) {
			appendReference(result, row.assetId, {
				type: 'page',
				id: row.pageKey,
				title: row.pageKey === 'about' ? 'About 页面' : row.pageKey,
				href: row.pageKey === 'about' ? '/admin/about' : '/admin'
			});
		}
		for (const row of friendRows) {
			if (!row.assetId) continue;
			appendReference(result, row.assetId, {
				type: 'friend',
				id: row.id,
				title: `友链：${row.title}`,
				href: '/admin/friends'
			});
		}
		for (const row of siteConfigRows) {
			if (!row.assetId) continue;
			appendReference(result, row.assetId, {
				type: 'site',
				id: 'default',
				title: '站点头像',
				href: '/admin/site'
			});
		}
		for (const row of backgroundRows) {
			if (!row.assetId) continue;
			appendReference(result, row.assetId, {
				type: 'site',
				id: 'default-background',
				title: '主页背景',
				href: '/admin/site'
			});
		}
		return result;
	}
}

function assetHasReference(database: Database): SQL {
	return or(
		exists(
			database
				.select({ value: sql`1` })
				.from(postAssets)
				.innerJoin(posts, eq(postAssets.postId, posts.id))
				.where(and(eq(postAssets.assetId, assets.id), isNull(posts.deletedAt)))
		),
		exists(
			database
				.select({ value: sql`1` })
				.from(sitePageAssets)
				.where(eq(sitePageAssets.assetId, assets.id))
		),
		exists(
			database
				.select({ value: sql`1` })
				.from(friendLinks)
				.where(eq(friendLinks.avatarAssetId, assets.id))
		),
		exists(
			database
				.select({ value: sql`1` })
				.from(siteConfigs)
				.where(or(eq(siteConfigs.avatarAssetId, assets.id), eq(siteConfigs.backgroundAssetId, assets.id)))
		)
	)!;
}

function appendReference(
	result: Map<string, AssetReference[]>,
	assetId: string,
	reference: AssetReference
): void {
	const references = result.get(assetId) ?? [];
	references.push(reference);
	result.set(assetId, references);
}
