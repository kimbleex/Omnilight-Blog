import { afterEach, describe, expect, it, vi } from 'vitest';

import { AliEmbeddingProvider } from '../src/server/indexing/embedding';

const vector = () => Array.from({ length: 768 }, () => 0.01);
const config = {
	apiUrl: 'https://workspace.cn-beijing.maas.aliyuncs.com/compatible-mode/v1',
	apiKey: 'test-key',
	model: 'qwen3.7-text-embedding-flash'
};

describe('Ali embedding provider', () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it('requests 768 dimensions from the compatible embeddings endpoint', async () => {
		const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
			const body = JSON.parse(String(init?.body));
			expect(body).toMatchObject({ model: config.model, input: 'document', dimensions: 768 });
			expect(init?.headers).toMatchObject({ authorization: 'Bearer test-key' });
			return Response.json({ data: [{ index: 0, embedding: vector() }] });
		});
		vi.stubGlobal('fetch', fetchMock);

		const [embedding] = await new AliEmbeddingProvider(config).embedDocuments(['document']);
		expect(embedding).toHaveLength(768);
		expect(String(fetchMock.mock.calls[0]?.[0])).toBe(`${config.apiUrl}/embeddings`);
	});

	it('batches documents and restores response order by index', async () => {
		const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
			const body = JSON.parse(String(init?.body));
			const input = Array.isArray(body.input) ? body.input : [body.input];
			return Response.json({ data: input.map((_: string, index: number) => ({
				index,
				embedding: Array.from({ length: 768 }, () => index)
			})).reverse() });
		});
		vi.stubGlobal('fetch', fetchMock);

		const vectors = await new AliEmbeddingProvider(config).embedDocuments(Array.from({ length: 21 }, (_, i) => `chunk ${i}`));
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(vectors).toHaveLength(21);
		expect(vectors[0]?.[0]).toBe(0);
		expect(vectors[19]?.[0]).toBe(19);
	});

	it('embeds assistant queries at 768 dimensions', async () => {
		vi.stubGlobal('fetch', vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
			expect(JSON.parse(String(init?.body)).parameters).toEqual({ text_type: 'query' });
			return Response.json({ data: [{ embedding: vector() }] });
		}));
		await expect(new AliEmbeddingProvider(config).embedQuery('question')).resolves.toHaveLength(768);
	});

	it('rejects malformed dimensions', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => Response.json({ data: [{ embedding: [0.01] }] })));
		await expect(new AliEmbeddingProvider(config).embedQuery('question')).rejects.toThrow('exactly 768');
	});

	it('reports the underlying network error after retrying', async () => {
		vi.useFakeTimers();
		const networkError = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
		const fetchMock = vi.fn(async () => { throw networkError; });
		vi.stubGlobal('fetch', fetchMock);

		const result = new AliEmbeddingProvider(config).embedDocuments(['document']);
		const rejection = expect(result).rejects.toThrow(
			'Embedding network request failed after 3 attempts: ECONNRESET: read ECONNRESET'
		);
		await vi.runAllTimersAsync();
		await rejection;
		expect(fetchMock).toHaveBeenCalledTimes(3);
	});

	it('waits for active batches and stops scheduling new ones after a failure', async () => {
		const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
			const body = JSON.parse(String(init?.body));
			if (body.input[0] === 'failed') return new Response('invalid request', { status: 400 });
			await new Promise((resolve) => setTimeout(resolve, 10));
			return Response.json({ data: body.input.map((_: string, index: number) => ({ index, embedding: vector() })) });
		});
		vi.stubGlobal('fetch', fetchMock);

		await expect(new AliEmbeddingProvider({ ...config, concurrency: 2 }).embedDocuments([
			...Array.from({ length: 20 }, (_, index) => index === 0 ? 'failed' : 'other'),
			...Array.from({ length: 20 }, () => 'active'),
			'not-started'
		])).rejects.toThrow('Embedding request failed (400): invalid request');
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});
});
