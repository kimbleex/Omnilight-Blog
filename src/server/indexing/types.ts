import type { TocEntry } from '../db/schema';

export const EMBEDDING_DIMENSIONS = 768;

export type VectorIndexState = 'unindexed' | 'ready' | 'stale' | 'processing' | 'failed';

export interface VectorIndexItem {
	postId: string;
	title: string;
	slug: string;
	publicVersion: number;
	indexedVersion: number | null;
	indexingStatus: 'pending' | 'processing' | 'ready' | 'failed';
	state: VectorIndexState;
	chunkCount: number;
	publishedAt: string;
	updatedAt: string;
}

export interface VectorIndexListResult {
	items: VectorIndexItem[];
	total: number;
	page: number;
	pageSize: number;
	totalPages: number;
	summary: {
		total: number;
		ready: number;
		attention: number;
		processing: number;
	};
}

export interface ChunkingPost {
	title: string;
	slug: string;
	contentMd: string;
	toc?: TocEntry[];
}

export interface MarkdownChunk {
	chunkIndex: number;
	heading: string | null;
	anchor: string | null;
	headingPath: string[];
	blockStart: number;
	blockEnd: number;
	sourceStartLine: number;
	sourceEndLine: number;
	partIndex: number;
	partCount: number;
	content: string;
	embeddingText: string;
	tokenCount: number;
}

export interface MaterializedChunk extends MarkdownChunk {
	id: string;
	vectorId: string;
	contentHash: string;
}

export interface EmbeddingProvider {
	readonly model: string;
	embedDocuments(texts: string[]): Promise<number[][]>;
}

export interface QueryEmbeddingProvider {
	readonly model: string;
	embedQuery(text: string): Promise<number[]>;
}

export interface VectorRecord {
	id: string;
	values: number[];
	metadata: Record<string, string | number | boolean | string[]>;
}

export interface VectorIndexAdapter {
	upsert(vectors: VectorRecord[]): Promise<{ mutationId: string | null }>;
	deleteByIds(ids: string[]): Promise<{ mutationId: string | null }>;
	getExistingIds(ids: string[]): Promise<Set<string>>;
}

export interface VectorSearchMatch {
	id: string;
	score: number;
}

export interface VectorSearchAdapter {
	query(values: number[], topK: number): Promise<VectorSearchMatch[]>;
}
