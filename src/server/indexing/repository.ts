import { and, count, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';

import { ConflictError } from '../auth/errors';
import type { Database } from '../db/client';
import { auditLogs, contentChunks, postPublications, posts, type TocEntry } from '../db/schema';
import type { MaterializedChunk } from './types';

export interface IndexingTarget {
	postId: string;
	postVersion: number;
}

export interface IndexingActor {
	userId: string;
	requestId?: string;
}

export interface PublicationSource {
	postId: string;
	postVersion: number;
	title: string;
	slug: string;
	contentMd: string;
	toc: TocEntry[];
	categoryId: string | null;
	publishedAt: Date | null;
}

export interface PublicationIndexRecord {
	postId: string;
	title: string;
	slug: string;
	publicVersion: number;
	indexedVersion: number | null;
	indexingStatus: 'pending' | 'processing' | 'ready' | 'failed';
	embeddingModel: string | null;
	chunkCount: number;
	publishedAt: Date;
	updatedAt: Date;
}

export class IndexingRepository {
	constructor(private readonly database: Database) {}

	async listPublicationIndexRecords(): Promise<PublicationIndexRecord[]> {
		const [publications, chunkCounts] = await Promise.all([
			this.database
				.select({
					postId: postPublications.postId,
					title: postPublications.title,
					slug: postPublications.slug,
					publicVersion: postPublications.postVersion,
					indexedVersion: posts.indexedVersion,
					indexingStatus: posts.indexingStatus,
					publishedAt: postPublications.publishedAt,
					updatedAt: postPublications.updatedAt
				})
				.from(postPublications)
				.innerJoin(posts, eq(posts.id, postPublications.postId))
				.where(isNull(posts.deletedAt))
				.orderBy(desc(postPublications.updatedAt), desc(postPublications.postId)),
			this.database
				.select({
					postId: contentChunks.postId,
					postVersion: contentChunks.postVersion,
					embeddingModel: contentChunks.embeddingModel,
					value: count()
				})
				.from(contentChunks)
				.groupBy(contentChunks.postId, contentChunks.postVersion, contentChunks.embeddingModel)
		]);
		const counts = new Map(
			chunkCounts.map((row) => [`${row.postId}:${row.postVersion}`, row])
		);
		return publications.map((publication) => ({
			...publication,
				chunkCount: publication.indexedVersion
					? Number(counts.get(`${publication.postId}:${publication.indexedVersion}`)?.value ?? 0)
					: 0,
				embeddingModel: publication.indexedVersion
					? counts.get(`${publication.postId}:${publication.indexedVersion}`)?.embeddingModel ?? null
					: null
		}));
	}

	async getPublicationSource(postId: string): Promise<PublicationSource | null> {
		const [source] = await this.database
			.select({
				postId: postPublications.postId,
				postVersion: postPublications.postVersion,
				title: postPublications.title,
				slug: postPublications.slug,
				contentMd: postPublications.contentMd,
				toc: postPublications.toc,
				categoryId: postPublications.categoryId,
				publishedAt: postPublications.publishedAt
			})
			.from(postPublications)
			.innerJoin(posts, eq(posts.id, postPublications.postId))
			.where(and(eq(postPublications.postId, postId), isNull(posts.deletedAt)))
			.limit(1);
		return source ?? null;
	}

	async vectorIdsForPost(postId: string): Promise<string[]> {
		const rows = await this.database
			.select({ vectorId: contentChunks.vectorId })
			.from(contentChunks)
			.where(eq(contentChunks.postId, postId));
		return rows.map((row) => row.vectorId);
	}

	async embeddingModelForPost(postId: string, postVersion: number): Promise<string | null> {
		const [row] = await this.database
			.select({ model: contentChunks.embeddingModel })
			.from(contentChunks)
			.where(and(eq(contentChunks.postId, postId), eq(contentChunks.postVersion, postVersion)))
			.limit(1);
		return row?.model ?? null;
	}

	async finalizeIndex(
		target: IndexingTarget,
		chunks: MaterializedChunk[],
		embeddingModel: string,
		actor?: IndexingActor
	): Promise<string[]> {
		return this.database.transaction(async (transaction) => {
			const [publication] = await transaction
				.select({ version: postPublications.postVersion })
				.from(postPublications)
				.where(eq(postPublications.postId, target.postId))
				.for('update')
				.limit(1);
			if (!publication || publication.version !== target.postVersion) {
				throw new ConflictError('公开版本已变化，请重新向量化。');
			}

			const oldChunks = await transaction
				.select({ vectorId: contentChunks.vectorId })
				.from(contentChunks)
				.where(and(eq(contentChunks.postId, target.postId), ne(contentChunks.postVersion, target.postVersion)));
			await transaction
				.delete(contentChunks)
				.where(and(eq(contentChunks.postId, target.postId), eq(contentChunks.postVersion, target.postVersion)));
			if (chunks.length > 0) {
				const indexedAt = new Date();
				await transaction.insert(contentChunks).values(chunks.map((chunk) => ({
					id: chunk.id,
					postId: target.postId,
					postVersion: target.postVersion,
					chunkIndex: chunk.chunkIndex,
					heading: chunk.heading,
					anchor: chunk.anchor,
					headingPath: chunk.headingPath,
					blockStart: chunk.blockStart,
					blockEnd: chunk.blockEnd,
					sourceStartLine: chunk.sourceStartLine,
					sourceEndLine: chunk.sourceEndLine,
					partIndex: chunk.partIndex,
					partCount: chunk.partCount,
					content: chunk.content,
					tokenCount: chunk.tokenCount,
					contentHash: chunk.contentHash,
					vectorId: chunk.vectorId,
					embeddingModel,
					indexedAt
				})));
			}
			await transaction
				.update(posts)
				.set({
					indexedVersion: target.postVersion,
					indexingStatus: 'ready'
				})
				.where(eq(posts.id, target.postId));
			if (actor) {
				await transaction.insert(auditLogs).values({
					actorUserId: actor.userId,
					action: 'post.vectorized',
					entityType: 'post',
					entityId: target.postId,
					requestId: actor.requestId,
					metadata: { version: target.postVersion }
				});
			}
			return oldChunks.map((chunk) => chunk.vectorId);
		});
	}

	async removeChunksByVectorIds(vectorIds: string[]): Promise<void> {
		if (vectorIds.length === 0) return;
		await this.database.delete(contentChunks).where(inArray(contentChunks.vectorId, vectorIds));
	}

	async completePurge(postId: string, actor?: IndexingActor): Promise<void> {
		await this.database.transaction(async (transaction) => {
			await transaction.delete(contentChunks).where(eq(contentChunks.postId, postId));
			const [publication] = await transaction
				.select({ postId: postPublications.postId })
				.from(postPublications)
				.where(eq(postPublications.postId, postId))
				.limit(1);
			await transaction
				.update(posts)
				.set({ indexedVersion: null, indexingStatus: publication ? 'pending' : 'ready' })
				.where(eq(posts.id, postId));
			if (actor) {
				await transaction.insert(auditLogs).values({
					actorUserId: actor.userId,
					action: 'post.vectors_deleted',
					entityType: 'post',
					entityId: postId,
					requestId: actor.requestId
				});
			}
		});
	}

	async markFailed(target: IndexingTarget): Promise<void> {
		await this.database
			.update(posts)
			.set({
				// A concurrent attempt may already have finalized this version. Preserve
				// that successful result instead of letting a later failure overwrite it.
				indexingStatus: sql`case
					when ${posts.indexedVersion} = ${target.postVersion}
						then 'ready'::post_indexing_status
					else 'failed'::post_indexing_status
				end`
			})
			.where(and(
				eq(posts.id, target.postId),
				isNull(posts.deletedAt),
				sql`exists (
					select 1 from ${postPublications}
					where ${postPublications.postId} = ${posts.id}
						and ${postPublications.postVersion} = ${target.postVersion}
				)`
			));
	}
}
