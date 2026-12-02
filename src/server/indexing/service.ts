import { chunkMarkdown } from './chunker';
import { materializeChunks } from './identity';
import {
	IndexingRepository,
	type IndexingActor,
	type PublicationIndexRecord,
	type PublicationSource
} from './repository';
import { NotFoundError } from '../auth/errors';
import type { VectorIndexListQuery } from './contracts';
import type {
	EmbeddingProvider,
	MaterializedChunk,
	VectorIndexAdapter,
	VectorIndexItem,
	VectorIndexListResult,
	VectorIndexState,
	VectorRecord
} from './types';

export interface IndexingResult {
	chunkCount: number;
	postVersion: number;
}

export class IndexingService {
	constructor(
		private readonly repository: IndexingRepository,
		private readonly embeddings: EmbeddingProvider,
		private readonly vectors: VectorIndexAdapter
	) {}

	async list(input: VectorIndexListQuery): Promise<VectorIndexListResult> {
		return listVectorIndexes(this.repository, input, this.embeddings.model);
	}

	async indexPost(postId: string, actor?: IndexingActor): Promise<IndexingResult> {
		const source = await this.repository.getPublicationSource(postId);
		if (!source) throw new NotFoundError('只能向量化已发布的文章。');
		return this.indexPublication(source, actor);
	}

	private async indexPublication(source: PublicationSource, actor?: IndexingActor): Promise<IndexingResult> {
		const target = { postId: source.postId, postVersion: source.postVersion };
		try {
			const chunks = await this.writeVersion(source);
			const oldVectorIds = await this.repository.finalizeIndex(
				target,
				chunks,
				this.embeddings.model,
				actor
			);
			await this.cleanupOldVectors(oldVectorIds);
			return { chunkCount: chunks.length, postVersion: source.postVersion };
		} catch (error) {
			await this.repository.markFailed(target);
			throw error;
		}
	}

	async purgePost(postId: string, actor?: IndexingActor): Promise<void> {
		const vectorIds = await this.repository.vectorIdsForPost(postId);
		if (vectorIds.length > 0) {
			await this.vectors.deleteByIds(vectorIds);
		}
		await this.repository.completePurge(postId, actor);
	}

	private async writeVersion(source: PublicationSource): Promise<MaterializedChunk[]> {
		const chunks = await materializeChunks(
			source.postId,
			source.postVersion,
			chunkMarkdown({
				title: source.title,
				slug: source.slug,
				contentMd: source.contentMd,
				toc: source.toc
			})
		);
		if (chunks.length === 0) return chunks;
		const vectorIds = chunks.map((chunk) => chunk.vectorId);
		const existingIds = await this.vectors.getExistingIds(vectorIds);
		const indexedModel = await this.repository.embeddingModelForPost(source.postId, source.postVersion);
		const missingChunks = chunks.filter((chunk) =>
			(indexedModel !== null && indexedModel !== this.embeddings.model) || !existingIds.has(chunk.vectorId)
		);
		if (missingChunks.length === 0) return chunks;

		const values = await this.embeddings.embedDocuments(missingChunks.map((chunk) => chunk.embeddingText));
		if (values.length !== missingChunks.length) {
			throw new Error('Embedding 返回数量与文章缺失分块数量不一致。');
		}
		const vectors: VectorRecord[] = missingChunks.map((chunk, index) => ({
			id: chunk.vectorId,
			values: values[index]!,
			metadata: {
				postId: source.postId,
				postVersion: source.postVersion,
				status: 'published',
				...(source.categoryId ? { categoryId: source.categoryId } : {}),
				...(source.publishedAt
					? { publishedAt: Math.floor(source.publishedAt.getTime() / 1_000) }
					: {}),
				chunkIndex: chunk.chunkIndex,
				headingPath: chunk.headingPath
			}
		}));
		// Vectorize applies accepted mutations asynchronously. Finalize the database
		// state without holding this request open for read-after-write visibility.
		await this.vectors.upsert(vectors);
		return chunks;
	}

	private async cleanupOldVectors(vectorIds: string[]): Promise<void> {
		if (vectorIds.length === 0) return;
		try {
			await this.vectors.deleteByIds(vectorIds);
			await this.repository.removeChunksByVectorIds(vectorIds);
		} catch (error) {
			// The new index is active. Retain old rows so a later reindex or purge can retry cleanup.
			console.error('Failed to clean up vectors from an older publication.', { vectorIds, error });
		}
	}
}

export async function listVectorIndexes(
	repository: IndexingRepository,
	input: VectorIndexListQuery,
	expectedModel?: string
): Promise<VectorIndexListResult> {
	const records = await repository.listPublicationIndexRecords();
	const allItems = records.map((record) => toIndexItem(record, expectedModel));
	const summary = {
		total: allItems.length,
		ready: allItems.filter((item) => item.state === 'ready').length,
		attention: allItems.filter((item) => !['ready', 'processing'].includes(item.state)).length,
		processing: allItems.filter((item) => item.state === 'processing').length
	};
	const normalizedQuery = input.query.toLocaleLowerCase('zh-CN');
	const filtered = allItems.filter((item) => {
		if (normalizedQuery && !`${item.title}\n${item.slug}`.toLocaleLowerCase('zh-CN').includes(normalizedQuery)) {
			return false;
		}
		if (input.status === 'all') return true;
		if (input.status === 'attention') return !['ready', 'processing'].includes(item.state);
		return item.state === input.status;
	});
	const offset = (input.page - 1) * input.pageSize;
	return {
		items: filtered.slice(offset, offset + input.pageSize),
		total: filtered.length,
		page: input.page,
		pageSize: input.pageSize,
		totalPages: Math.max(1, Math.ceil(filtered.length / input.pageSize)),
		summary
	};
}

function toIndexItem(record: PublicationIndexRecord, expectedModel?: string): VectorIndexItem {
	return {
		...record,
		state: indexState(record, expectedModel),
		publishedAt: record.publishedAt.toISOString(),
		updatedAt: record.updatedAt.toISOString()
	};
}

function indexState(record: PublicationIndexRecord, expectedModel?: string): VectorIndexState {
	if (record.indexingStatus === 'processing') return 'processing';
	if (record.indexingStatus === 'failed') return 'failed';
	if (record.indexedVersion === null) return 'unindexed';
	return record.indexedVersion === record.publicVersion &&
		(!expectedModel || record.embeddingModel === expectedModel) ? 'ready' : 'stale';
}
