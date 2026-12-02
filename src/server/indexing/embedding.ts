import {
	EMBEDDING_DIMENSIONS,
	type EmbeddingProvider,
	type QueryEmbeddingProvider
} from './types';

export interface AliEmbeddingConfig {
	apiUrl: string;
	apiKey: string;
	model: string;
	dimensions?: number;
	concurrency?: number;
}

interface EmbeddingResponse {
	data?: Array<{ index?: number; embedding?: unknown }>;
}

export class AliEmbeddingProvider implements EmbeddingProvider, QueryEmbeddingProvider {
	readonly model: string;
	private readonly endpoint: string;
	private readonly dimensions: number;
	private readonly concurrency: number;

	constructor(private readonly config: AliEmbeddingConfig) {
		this.model = config.model.trim();
		if (!this.model) throw new Error('EMBEDDING_MODEL_NAME is required.');
		this.endpoint = embeddingEndpoint(config.apiUrl);
		this.dimensions = config.dimensions ?? EMBEDDING_DIMENSIONS;
		this.concurrency = Math.max(1, Math.min(config.concurrency ?? 4, 10));
		if (this.dimensions !== EMBEDDING_DIMENSIONS) {
			throw new Error(`Embedding dimensions must be ${EMBEDDING_DIMENSIONS}.`);
		}
	}

	async embedDocuments(texts: string[]): Promise<number[][]> {
		const batches = Array.from({ length: Math.ceil(texts.length / 20) }, (_, index) =>
			texts.slice(index * 20, (index + 1) * 20)
		);
		const results = new Array<number[][]>(batches.length);
		let cursor = 0;
		let firstError: unknown;
		const workers = Array.from({ length: Math.min(this.concurrency, batches.length) }, async () => {
			while (firstError === undefined && cursor < batches.length) {
				const index = cursor++;
				try {
					results[index] = await this.embed(batches[index]!);
				} catch (error) {
					if (firstError === undefined) firstError = error;
				}
			}
		});
		await Promise.all(workers);
		if (firstError !== undefined) throw firstError;
		return results.flat();
	}

	async embedQuery(text: string): Promise<number[]> {
		return (await this.embed([text], true))[0]!;
	}

	private async embed(texts: string[], query = false): Promise<number[][]> {
		const response = await fetchWithRetry(this.endpoint, {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				authorization: `Bearer ${this.config.apiKey}`
			},
			body: JSON.stringify({
				model: this.model,
				input: texts.length === 1 ? texts[0] : texts,
				dimensions: this.dimensions,
				encoding_format: 'float',
				...(query ? { parameters: { text_type: 'query' } } : {})
			})
		});

		if (!response.ok) {
			const detail = (await response.text()).slice(0, 500);
			throw new Error(`Embedding request failed (${response.status}): ${detail}`);
		}

		const payload = await response.json() as EmbeddingResponse;
		const data = payload.data;
		if (!Array.isArray(data) || data.length !== texts.length) {
			throw new Error('Embedding response count does not match the request.');
		}
		const values = new Array<number[]>(texts.length);
		for (const [position, item] of data.entries()) {
			const index = item.index ?? position;
			if (!Number.isInteger(index) || index < 0 || index >= texts.length || values[index]) {
				throw new Error('Embedding response contains an invalid index.');
			}
			if (!Array.isArray(item.embedding) || item.embedding.length !== this.dimensions ||
				item.embedding.some((value) => typeof value !== 'number' || !Number.isFinite(value))) {
				throw new Error(`Embedding response must contain exactly ${this.dimensions} numeric values.`);
			}
			values[index] = item.embedding as number[];
		}
		return values;
	}
}

function embeddingEndpoint(apiUrl: string): string {
	const url = new URL(apiUrl);
	url.pathname = `${url.pathname.replace(/\/+$/u, '')}/embeddings`;
	url.search = '';
	url.hash = '';
	return url.toString();
}

async function fetchWithRetry(url: string, init: RequestInit): Promise<Response> {
	let lastError: unknown;
	const attempts = 3;
	for (let attempt = 0; attempt < attempts; attempt += 1) {
		try {
			const response = await fetch(url, init);
			if (response.status !== 429 && response.status < 500) return response;
			lastError = new Error(`Embedding service returned ${response.status}.`);
			if (attempt === attempts - 1) return response;
			await response.body?.cancel();
		} catch (error) {
			lastError = error;
			if (attempt === attempts - 1) {
				throw new Error(
					`Embedding network request failed after ${attempts} attempts: ${networkErrorDetail(error)}`,
					{ cause: error }
				);
			}
		}
		await delay(250 * 2 ** attempt);
	}
	throw lastError;
}

function networkErrorDetail(error: unknown): string {
	let current: unknown = error;
	for (let depth = 0; depth < 4 && current; depth += 1) {
		if (!(current instanceof Error)) return String(current);
		const cause = (current as Error & { cause?: unknown }).cause;
		const code = (current as Error & { code?: unknown }).code;
		if (typeof code === 'string' && code) {
			return current.message && current.message !== code
				? `${code}: ${current.message}`
				: code;
		}
		if (!cause || current.message !== 'fetch failed') return current.message || current.name;
		current = cause;
	}
	return 'unknown network error';
}

function delay(milliseconds: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
