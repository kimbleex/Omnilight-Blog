import type {
	VectorIndexAdapter,
	VectorRecord,
	VectorSearchAdapter,
	VectorSearchMatch
} from './types';

interface VectorizeBinding {
	query(vector: number[], options?: VectorizeQueryOptions): Promise<VectorizeMatches>;
	upsert(vectors: VectorizeVector[]): Promise<VectorizeAsyncMutation | VectorizeVectorMutation>;
	deleteByIds(ids: string[]): Promise<VectorizeAsyncMutation | VectorizeVectorMutation>;
	getByIds(ids: string[]): Promise<VectorizeVector[]>;
}

export class CloudflareVectorizeAdapter implements VectorIndexAdapter, VectorSearchAdapter {
	constructor(private readonly index: VectorizeBinding) {}

	async query(values: number[], topK: number): Promise<VectorSearchMatch[]> {
		const result = await this.index.query(values, {
			topK: Math.max(1, Math.min(topK, 100)),
			returnValues: false,
			returnMetadata: 'none',
			filter: { status: 'published' }
		});
		return result.matches.map((match) => ({ id: match.id, score: match.score }));
	}

	async upsert(vectors: VectorRecord[]): Promise<{ mutationId: string | null }> {
		let latestMutationId: string | null = null;
		for (const batch of batches(vectors, 500)) {
			const result = await this.index.upsert(batch as VectorizeVector[]);
			latestMutationId = mutationId(result) ?? latestMutationId;
		}
		return { mutationId: latestMutationId };
	}

	async deleteByIds(ids: string[]): Promise<{ mutationId: string | null }> {
		if (ids.length === 0) return { mutationId: null };
		let latestMutationId: string | null = null;
		for (const batch of batches(ids, 500)) {
			const result = await this.index.deleteByIds(batch);
			latestMutationId = mutationId(result) ?? latestMutationId;
		}
		return { mutationId: latestMutationId };
	}

	async getExistingIds(ids: string[]): Promise<Set<string>> {
		const found = new Set<string>();
		for (const batch of batches(ids, 100)) {
			for (const vector of await this.index.getByIds(batch)) found.add(vector.id);
		}
		return found;
	}
}

function mutationId(result: VectorizeAsyncMutation | VectorizeVectorMutation): string | null {
	return 'mutationId' in result ? result.mutationId : null;
}

function batches<T>(values: T[], size: number): T[][] {
	const result: T[][] = [];
	for (let index = 0; index < values.length; index += size) {
		result.push(values.slice(index, index + size));
	}
	return result;
}
