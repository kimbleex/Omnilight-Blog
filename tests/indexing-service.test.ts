import { describe, expect, it, vi } from 'vitest';

import { IndexingRepository, type PublicationSource } from '../src/server/indexing/repository';
import { IndexingService } from '../src/server/indexing/service';
import type { VectorIndexAdapter, VectorRecord } from '../src/server/indexing/types';

const postId = '11111111-1111-4111-8111-111111111111';
const source: PublicationSource = {
	postId,
	postVersion: 2,
	title: 'Manual indexing',
	slug: 'manual-indexing',
	contentMd: '## Section\n\nParagraph.',
	toc: [{ depth: 2, text: 'Section', anchor: 'section' }],
	categoryId: null,
	publishedAt: new Date('2026-08-29T00:00:00.000Z')
};

describe('manual vector indexing', () => {
	it('indexes the current public snapshot and cleans up the previous version', async () => {
		const finalizeIndex = vi.fn(async () => ['old-vector']);
		const removeChunksByVectorIds = vi.fn(async () => undefined);
		const repository = {
			getPublicationSource: vi.fn(async () => source),
			embeddingModelForPost: vi.fn(async () => null),
			finalizeIndex,
			removeChunksByVectorIds,
			markFailed: vi.fn(async () => undefined)
		} as unknown as IndexingRepository;
		const embedDocuments = vi.fn(async (texts: string[]) =>
			texts.map(() => Array.from({ length: 768 }, () => 0.01))
		);
		const existing = new Set<string>();
		const upsert = vi.fn(async (vectors: VectorRecord[]) => {
			for (const vector of vectors) existing.add(vector.id);
			return { mutationId: 'upsert' };
		});
		const deleteByIds = vi.fn(async (ids: string[]) => {
			for (const id of ids) existing.delete(id);
			return { mutationId: 'delete' };
		});
		const service = new IndexingService(
			repository,
			{ model: 'test-model', embedDocuments },
			vectorAdapter({
				upsert,
				deleteByIds,
				getExistingIds: async (ids) => new Set(ids.filter((id) => existing.has(id)))
			})
		);

		await expect(service.indexPost(postId)).resolves.toEqual({ chunkCount: 1, postVersion: 2 });
		expect(embedDocuments).toHaveBeenCalledOnce();
		expect(upsert).toHaveBeenCalledOnce();
		expect(upsert.mock.invocationCallOrder[0]).toBeLessThan(finalizeIndex.mock.invocationCallOrder[0]!);
		expect(finalizeIndex).toHaveBeenCalledWith(
			{ postId, postVersion: 2 },
			expect.arrayContaining([expect.objectContaining({ vectorId: expect.any(String) })]),
			'test-model',
			undefined
		);
		expect(deleteByIds).toHaveBeenCalledWith(['old-vector']);
		expect(removeChunksByVectorIds).toHaveBeenCalledWith(['old-vector']);
	});

	it('marks the public version failed when embedding fails', async () => {
		const failure = new Error('embedding unavailable');
		const markFailed = vi.fn(async () => undefined);
		const repository = {
			getPublicationSource: vi.fn(async () => source),
			embeddingModelForPost: vi.fn(async () => null),
			markFailed
		} as unknown as IndexingRepository;
		const service = new IndexingService(
			repository,
			{ model: 'test-model', embedDocuments: vi.fn(async () => { throw failure; }) },
			vectorAdapter()
		);

		await expect(service.indexPost(postId)).rejects.toBe(failure);
		expect(markFailed).toHaveBeenCalledWith({ postId, postVersion: 2 });
	});

	it('resumes after a request is interrupted after Vectorize accepts the upsert', async () => {
		const finalizeIndex = vi.fn(async () => []);
		const markFailed = vi.fn(async () => undefined);
		const repository = {
			getPublicationSource: vi.fn(async () => source),
			embeddingModelForPost: vi.fn(async () => null),
			finalizeIndex,
			removeChunksByVectorIds: vi.fn(async () => undefined),
			markFailed
		} as unknown as IndexingRepository;
		const existing = new Set<string>();
		let interrupted = true;
		const embedDocuments = vi.fn(async (texts: string[]) =>
			texts.map(() => Array.from({ length: 768 }, () => 0.01))
		);
		const upsert = vi.fn(async (vectors: VectorRecord[]) => {
			for (const vector of vectors) existing.add(vector.id);
			if (interrupted) {
				interrupted = false;
				throw new Error('request interrupted after upsert');
			}
			return { mutationId: 'upsert' };
		});
		const service = new IndexingService(
			repository,
			{ model: 'test-model', embedDocuments },
			vectorAdapter({
				upsert,
				getExistingIds: async (ids) => new Set(ids.filter((id) => existing.has(id)))
			})
		);

		await expect(service.indexPost(postId)).rejects.toThrow('request interrupted after upsert');
		await expect(service.indexPost(postId)).resolves.toEqual({ chunkCount: 1, postVersion: 2 });
		expect(embedDocuments).toHaveBeenCalledOnce();
		expect(upsert).toHaveBeenCalledOnce();
		expect(finalizeIndex).toHaveBeenCalledWith(
			{ postId, postVersion: 2 },
			expect.any(Array),
			'test-model',
			undefined
		);
		expect(markFailed).toHaveBeenCalledWith({ postId, postVersion: 2 });
	});

	it('re-embeds existing vectors when the stored model differs', async () => {
		const repository = {
			getPublicationSource: vi.fn(async () => source),
			embeddingModelForPost: vi.fn(async () => 'previous-model'),
			finalizeIndex: vi.fn(async () => []),
			markFailed: vi.fn(async () => undefined)
		} as unknown as IndexingRepository;
		const embedDocuments = vi.fn(async (texts: string[]) => texts.map(() => Array.from({ length: 768 }, () => 0.01)));
		const upsert = vi.fn(async () => ({ mutationId: null }));
		const service = new IndexingService(repository, { model: 'new-model', embedDocuments }, vectorAdapter({
			getExistingIds: async (ids) => new Set(ids),
			upsert
		}));

		await service.indexPost(postId);
		expect(embedDocuments).toHaveBeenCalledOnce();
		expect(upsert).toHaveBeenCalledOnce();
		expect(repository.finalizeIndex).toHaveBeenCalledWith(
			{ postId, postVersion: 2 }, expect.any(Array), 'new-model', undefined
		);
	});

	it('derives current, stale, missing, processing, and failed management states', async () => {
		const now = new Date('2026-08-29T00:00:00.000Z');
		const repository = {
			listPublicationIndexRecords: vi.fn(async () => [
				{ postId: 'ready', title: 'Ready', slug: 'ready', publicVersion: 2, indexedVersion: 2, indexingStatus: 'ready', embeddingModel: 'test-model', chunkCount: 3, publishedAt: now, updatedAt: now },
				{ postId: 'stale', title: 'Stale', slug: 'stale', publicVersion: 3, indexedVersion: 2, indexingStatus: 'pending', chunkCount: 2, publishedAt: now, updatedAt: now },
				{ postId: 'missing', title: 'Missing', slug: 'missing', publicVersion: 1, indexedVersion: null, indexingStatus: 'pending', chunkCount: 0, publishedAt: now, updatedAt: now },
				{ postId: 'working', title: 'Working', slug: 'working', publicVersion: 1, indexedVersion: null, indexingStatus: 'processing', chunkCount: 0, publishedAt: now, updatedAt: now },
				{ postId: 'failed', title: 'Failed', slug: 'failed', publicVersion: 2, indexedVersion: 1, indexingStatus: 'failed', chunkCount: 1, publishedAt: now, updatedAt: now }
			])
		} as unknown as IndexingRepository;
		const service = new IndexingService(
			repository,
			{ model: 'test-model', embedDocuments: async () => [] },
			vectorAdapter()
		);

		const all = await service.list({ query: '', status: 'all', page: 1, pageSize: 20 });
		expect(all.items.map((item) => item.state)).toEqual([
			'ready', 'stale', 'unindexed', 'processing', 'failed'
		]);
		expect(all.summary).toEqual({ total: 5, ready: 1, attention: 3, processing: 1 });
		const attention = await service.list({ query: '', status: 'attention', page: 1, pageSize: 20 });
		expect(attention.items.map((item) => item.postId)).toEqual(['stale', 'missing', 'failed']);
		const changedModel = new IndexingService(repository, { model: 'next-model', embedDocuments: async () => [] }, vectorAdapter());
		const changed = await changedModel.list({ query: '', status: 'all', page: 1, pageSize: 20 });
		expect(changed.items[0]?.state).toBe('stale');
	});

	it('purges vectors before clearing their database records', async () => {
		const completePurge = vi.fn(async () => undefined);
		const repository = {
			vectorIdsForPost: vi.fn(async () => ['vector-1']),
			completePurge
		} as unknown as IndexingRepository;
		const existing = new Set(['vector-1']);
		const deleteByIds = vi.fn(async (ids: string[]) => {
			for (const id of ids) existing.delete(id);
			return { mutationId: 'delete' };
		});
		const service = new IndexingService(
			repository,
			{ model: 'test-model', embedDocuments: async () => [] },
			vectorAdapter({
				deleteByIds,
				getExistingIds: async (ids) => new Set(ids.filter((id) => existing.has(id)))
			})
		);

		await service.purgePost(postId);
		expect(deleteByIds).toHaveBeenCalledWith(['vector-1']);
		expect(completePurge).toHaveBeenCalledWith(postId, undefined);
	});
});

function vectorAdapter(overrides: Partial<VectorIndexAdapter> = {}): VectorIndexAdapter {
	return {
		upsert: async () => ({ mutationId: null }),
		deleteByIds: async () => ({ mutationId: null }),
		getExistingIds: async () => new Set(),
		...overrides
	};
}
