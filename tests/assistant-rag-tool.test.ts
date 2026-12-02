import { describe, expect, it, vi } from 'vitest';

import { AssistantRepository, type RetrievedChunkRecord } from '../src/server/assistant/repository';
import { RagSearchTool } from '../src/server/assistant/rag-tool';

describe('blog search tool', () => {
	it('returns all 30 valid candidates with full excerpts', async () => {
		const chunks: RetrievedChunkRecord[] = Array.from({ length: 30 }, (_, index) => ({
			vectorId: `vector-${index}`,
			postId: 'one-post',
			postVersion: 1,
			title: 'One post',
			slug: 'one-post',
			heading: 'Shared heading',
			anchor: 'shared',
			headingPath: ['Shared heading'],
			content: `Chunk ${index}: ${'x'.repeat(4_500)}`,
			score: 0.4 - index / 100
		}));
		const query = vi.fn(async () => chunks.map((chunk) => ({ id: chunk.vectorId, score: chunk.score })));
		const findCurrentPublishedChunks = vi.fn(async () => chunks);
		const tool = new RagSearchTool(
			{ findCurrentPublishedChunks } as unknown as AssistantRepository,
			{ model: 'test', embedQuery: async () => Array.from({ length: 768 }, () => 0.01) },
			{ query }
		);

		const result = await tool.execute('{"query":"One post"}');
		const payload = JSON.parse(result.content) as {
			result_count: number;
			references: Array<{ id: number; excerpt: string }>;
		};
		expect(query).toHaveBeenCalledWith(expect.any(Array), 30);
		expect(findCurrentPublishedChunks).toHaveBeenCalledWith(
			chunks.map((chunk) => ({ id: chunk.vectorId, score: chunk.score }))
		);
		expect(result.sources).toHaveLength(30);
		expect(payload.result_count).toBe(30);
		expect(payload.references.map((reference) => reference.id)).toEqual(Array.from({ length: 30 }, (_, index) => index + 1));
		expect(payload.references[29]?.excerpt).toBe(chunks[29]?.content);
	});
});
