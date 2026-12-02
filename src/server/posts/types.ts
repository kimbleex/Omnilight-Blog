import type { TocEntry } from '../db/schema';

export type PostState = 'draft' | 'published';
export type PostIndexingState = 'pending' | 'processing' | 'ready' | 'failed';

export interface PostSummary {
	id: string;
	title: string;
	slug: string;
	excerpt: string | null;
	status: PostState;
	category: string | null;
	contentVersion: number;
	indexedVersion: number | null;
	indexingStatus: PostIndexingState;
	publishedAt: string | null;
	createdAt: string;
	updatedAt: string;
}

export interface PostDetail extends PostSummary {
	contentMd: string;
	contentHtml: string;
	toc: TocEntry[];
	tags: string[];
}

export interface AdminPostSummary extends PostSummary {
	tags: string[];
}

export interface AdjacentPost {
	title: string;
	slug: string;
}

export interface ArchivePost {
	id: string;
	title: string;
	slug: string;
	category: string | null;
	publishedAt: string;
	updatedAt: string;
}

export interface SearchPost {
	id: string;
	title: string;
	slug: string;
	snippet: string;
	category: string | null;
	publishedAt: string;
}

export interface PublishedPostResult {
	post: PostDetail;
	redirectedFrom: string | null;
	previous: AdjacentPost | null;
	next: AdjacentPost | null;
}

export interface PublicPostSummary extends PostSummary {
	wordCount: number;
	readingMinutes: number;
}

export interface PostListResult {
	items: AdminPostSummary[];
	total: number;
	page: number;
	pageSize: number;
	totalPages: number;
}

export interface DashboardSummary {
	total: number;
	drafts: number;
	published: number;
	recent: PostSummary[];
}

export interface PublicPostList {
	items: Array<PublicPostSummary & { tags: string[] }>;
	total: number;
	page: number;
	pageSize: number;
	totalPages: number;
}
