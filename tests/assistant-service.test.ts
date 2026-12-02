import { describe, expect, it, vi } from 'vitest';

import { AssistantRepository, type RetrievedChunkRecord } from '../src/server/assistant/repository';
import { AssistantService } from '../src/server/assistant/service';
import type {
	ChatCompletionMessage,
	ChatCompletionOptions,
	ChatCompletionResult,
	ChatProvider
} from '../src/server/assistant/types';
import type { QueryEmbeddingProvider, VectorSearchAdapter } from '../src/server/indexing/types';

const chunks: RetrievedChunkRecord[] = [
	{
		vectorId: 'vector-1',
		postId: 'post-1',
		postVersion: 3,
		title: 'Cloudflare RAG practice',
		slug: 'cloudflare-rag',
		heading: 'Vector search',
		anchor: 'vector-search',
		headingPath: ['Vector search'],
		content: 'Vectorize stores embeddings while PostgreSQL remains the source of truth.',
		score: 0.92
	},
	{
		vectorId: 'vector-2',
		postId: 'post-2',
		postVersion: 1,
		title: 'A title with spaces',
		slug: 'second post',
		heading: null,
		anchor: null,
		headingPath: [],
		content: 'Only published snapshots are allowed into assistant context.',
		score: 0.81
	}
];

describe('assistant agent service', () => {
	it('registers RAG as a tool and retrieves with model-generated arguments', async () => {
		const complete = vi.fn(async (
			messages: ChatCompletionMessage[],
			options?: ChatCompletionOptions
		): Promise<ChatCompletionResult> => {
			expect(messages[0]?.content).toContain('search_blog tool');
			expect(messages.at(-1)).toEqual({
				role: 'user',
				content: 'How is it used there?'
			});
			expect(options?.toolChoice).toBe('auto');
			expect(options?.tools?.[0]?.function.name).toBe('search_blog');
			expect(options?.tools?.[0]?.function.parameters).toMatchObject({
				required: ['query'],
				additionalProperties: false
			});
			return toolDecision('call-1', {
				query: 'Cloudflare Vectorize PostgreSQL architecture'
			});
		});
		const stream = vi.fn(async (messages: ChatCompletionMessage[]) => {
			const assistantMessage = messages.at(-2);
			const toolMessage = messages.at(-1);
			expect(assistantMessage).toMatchObject({
				role: 'assistant',
				toolCalls: [{ id: 'call-1', function: { name: 'search_blog' } }]
			});
			expect(toolMessage).toMatchObject({
				role: 'tool',
				name: 'search_blog',
				toolCallId: 'call-1'
			});
			if (toolMessage?.role !== 'tool') throw new Error('Expected tool message.');
			const result = JSON.parse(toolMessage.content) as Record<string, unknown>;
			expect(result).toMatchObject({
				ok: true,
				query: 'Cloudflare Vectorize PostgreSQL architecture',
				result_count: 2
			});
			expect(result.references).toEqual([
				expect.objectContaining({ id: 1, title: 'Cloudflare RAG practice' }),
				expect.objectContaining({ id: 2, title: 'A title with spaces' })
			]);
			return deltas('Grounded answer [1].');
		});
		const embedQuery = vi.fn(async () => Array.from({ length: 768 }, () => 0.01));
		const vectorQuery = vi.fn(async () => chunks.map((chunk) => ({
			id: chunk.vectorId,
			score: chunk.score
		})));
		const findCurrentPublishedChunks = vi.fn(async () => chunks);
		const service = new AssistantService(
			{ findCurrentPublishedChunks } as unknown as AssistantRepository,
			{ model: 'embedding-model', embedQuery },
			{ query: vectorQuery },
			{ complete, stream } satisfies ChatProvider
		);

		const prepared = await service.prepare({
			message: 'How is it used there?',
			history: [
				{ role: 'user', content: 'Tell me about the Cloudflare RAG post.' },
				{ role: 'assistant', content: 'Which part?' }
			],
			locale: 'en'
		});
		const output: string[] = [];
		for await (const delta of await prepared.deltas!) output.push(delta);

		expect(embedQuery).toHaveBeenCalledWith('Cloudflare Vectorize PostgreSQL architecture');
		expect(vectorQuery).toHaveBeenCalledWith(expect.any(Array), 30);
		expect(findCurrentPublishedChunks).toHaveBeenCalledWith([
			{ id: 'vector-1', score: 0.92 },
			{ id: 'vector-2', score: 0.81 }
		]);
		expect(output.join('')).toBe('Grounded answer [1].');
		expect(prepared.retrievalUsed).toBe(true);
		expect(prepared.immediate).toBeNull();
		expect(prepared.sources).toEqual([
			expect.objectContaining({
				id: 1,
				title: 'Cloudflare RAG practice',
				heading: 'Vector search',
				href: '/posts/cloudflare-rag#vector-search'
			}),
			expect.objectContaining({ id: 2, href: '/posts/second%20post' })
		]);
	});

	it('answers directly without invoking any retrieval dependency when no tool is selected', async () => {
		const complete = vi.fn(async (): Promise<ChatCompletionResult> => ({
			message: { role: 'assistant', content: 'Hello! What would you like to explore?' },
			finishReason: 'stop'
		}));
		const stream = vi.fn();
		const embedQuery = vi.fn();
		const vectorQuery = vi.fn();
		const findCurrentPublishedChunks = vi.fn();
		const service = new AssistantService(
			{ findCurrentPublishedChunks } as unknown as AssistantRepository,
			{ model: 'embedding-model', embedQuery } as unknown as QueryEmbeddingProvider,
			{ query: vectorQuery } as unknown as VectorSearchAdapter,
			{ complete, stream } as unknown as ChatProvider
		);

		const prepared = await service.prepare({ message: 'Hello', history: [], locale: 'en' });

		expect(prepared).toEqual({
			sources: [],
			deltas: null,
			immediate: 'Hello! What would you like to explore?',
			retrievalUsed: false
		});
		expect(embedQuery).not.toHaveBeenCalled();
		expect(vectorQuery).not.toHaveBeenCalled();
		expect(findCurrentPublishedChunks).not.toHaveBeenCalled();
		expect(stream).not.toHaveBeenCalled();
	});

	it('returns every tool result with distinct citation ids and preserves model reasoning', async () => {
		const firstCall = toolDecision('call-1', { query: 'first search' }).message.toolCalls![0]!;
		const secondCall = toolDecision('call-2', { query: 'second search' }).message.toolCalls![0]!;
		const stream = vi.fn(async (messages: ChatCompletionMessage[]) => {
			expect(messages.at(-3)).toMatchObject({
				role: 'assistant',
				reasoningContent: 'Look up both topics.',
				toolCalls: [{ id: 'call-1' }, { id: 'call-2' }]
			});
			const toolMessages = messages.slice(-2);
			expect(toolMessages.map((message) => message.role === 'tool' ? message.toolCallId : null))
				.toEqual(['call-1', 'call-2']);
			expect(toolMessages.map((message) => message.role === 'tool'
				? (JSON.parse(message.content) as { references: Array<{ id: number }> }).references.map((reference) => reference.id)
				: [])).toEqual([[1, 2], [3, 4]]);
			return deltas('Answer [1] and [3].');
		});
		const service = new AssistantService(
			{ findCurrentPublishedChunks: async () => chunks } as unknown as AssistantRepository,
			embeddings(),
			vectors(),
			{
				complete: async () => ({
					message: {
						role: 'assistant',
						content: null,
						reasoningContent: 'Look up both topics.',
						toolCalls: [firstCall, secondCall]
					},
					finishReason: 'tool_calls'
				}),
				stream
			} satisfies ChatProvider
		);

		const prepared = await service.prepare({ message: 'Compare them', history: [], locale: 'en' });
		expect(prepared.sources.map((source) => source.id)).toEqual([1, 2, 3, 4]);
		const output: string[] = [];
		for await (const delta of await prepared.deltas!) output.push(delta);
		expect(output.join('')).toBe('Answer [1] and [3].');
	});

	it('returns an empty RAG result to the model so it can produce the final answer', async () => {
		const stream = vi.fn(async (messages: ChatCompletionMessage[]) => {
			const toolMessage = messages.at(-1);
			if (toolMessage?.role !== 'tool') throw new Error('Expected tool message.');
			expect(JSON.parse(toolMessage.content)).toMatchObject({
				ok: true,
				query: 'an undocumented topic',
				result_count: 0,
				references: []
			});
			return deltas('I could not find that in the indexed articles.');
		});
		const service = new AssistantService(
			{ findCurrentPublishedChunks: vi.fn(async () => []) } as unknown as AssistantRepository,
			embeddings(),
			vectors(),
			{
					complete: vi.fn(async () => toolDecision('call-empty', {
						query: 'an undocumented topic'
					})),
				stream
			} satisfies ChatProvider
		);

		const prepared = await service.prepare({ message: 'unknown', history: [], locale: 'en' });
		const output: string[] = [];
		for await (const delta of await prepared.deltas!) output.push(delta);

		expect(output.join('')).toContain('could not find');
		expect(prepared.sources).toEqual([]);
		expect(prepared.immediate).toBeNull();
		expect(stream).toHaveBeenCalledOnce();
	});

	it('passes low-similarity candidates through publication validation', async () => {
		const findCurrentPublishedChunks = vi.fn(async () => []);
		const stream = vi.fn(async () => deltas('No relevant article was found.'));
		const service = new AssistantService(
			{ findCurrentPublishedChunks } as unknown as AssistantRepository,
			embeddings(),
			{ query: async () => [{ id: 'unrelated', score: 0.44 }] },
			{
					complete: vi.fn(async () => toolDecision('call-low-score', {
						query: 'unrelated'
					})),
				stream
			} satisfies ChatProvider
		);

		const prepared = await service.prepare({ message: 'unrelated', history: [], locale: 'en' });

		expect(findCurrentPublishedChunks).toHaveBeenCalledWith([{ id: 'unrelated', score: 0.44 }]);
		expect(prepared.sources).toEqual([]);
		expect(stream).toHaveBeenCalledOnce();
	});

	it('returns invalid model-generated arguments as a tool error without running retrieval', async () => {
		const embedQuery = vi.fn();
		const vectorQuery = vi.fn();
		const findCurrentPublishedChunks = vi.fn();
		const stream = vi.fn(async (messages: ChatCompletionMessage[]) => {
			const toolMessage = messages.at(-1);
			if (toolMessage?.role !== 'tool') throw new Error('Expected tool message.');
			expect(JSON.parse(toolMessage.content)).toMatchObject({
				ok: false,
				error: expect.stringContaining('Invalid search_blog arguments')
			});
			return deltas('I could not run the blog search.');
		});
		const service = new AssistantService(
			{ findCurrentPublishedChunks } as unknown as AssistantRepository,
			{ model: 'embedding-model', embedQuery } as unknown as QueryEmbeddingProvider,
			{ query: vectorQuery } as unknown as VectorSearchAdapter,
			{
				complete: vi.fn(async () => toolDecision('call-invalid', {
					query: 'Cloudflare',
					max_results: 99
				})),
				stream
			} satisfies ChatProvider
		);

		await service.prepare({ message: 'Search Cloudflare', history: [], locale: 'en' });

		expect(embedQuery).not.toHaveBeenCalled();
		expect(vectorQuery).not.toHaveBeenCalled();
		expect(findCurrentPublishedChunks).not.toHaveBeenCalled();
		expect(stream).toHaveBeenCalledOnce();
	});
});

function toolDecision(id: string, argumentsValue: Record<string, unknown>): ChatCompletionResult {
	return {
		message: {
			role: 'assistant',
			content: null,
			toolCalls: [{
				id,
				type: 'function',
				function: {
					name: 'search_blog',
					arguments: JSON.stringify(argumentsValue)
				}
			}]
		},
		finishReason: 'tool_calls'
	};
}

function embeddings(): QueryEmbeddingProvider {
	return {
		model: 'embedding-model',
		embedQuery: async () => Array.from({ length: 768 }, () => 0.01)
	};
}

function vectors(): VectorSearchAdapter {
	return {
		query: async () => chunks.map((chunk) => ({ id: chunk.vectorId, score: chunk.score }))
	};
}

async function* deltas(value: string): AsyncGenerator<string> {
	yield value;
}
