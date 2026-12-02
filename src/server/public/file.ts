import { SITE_BASE_CONFIG } from '../../../config';
import { getCachedFileContent, loadFileContent, type FileContent, type FilePost } from '../../file/content';
import { renderMarkdown } from '../markdown/render';
import type { Database } from '../db/client';
import type { PublicPostList, PublishedPostResult } from '../posts/types';
import type { SiteIdentity } from '../site-config/types';
import { searchFileIndex } from '../../lib/file-search';
import friends from '../../content/friends.json';

let contentPromise: Promise<FileContent> | undefined;

export function getFileContent(): Promise<FileContent> {
	if (import.meta.env.DEV) return getCachedFileContent();
	return contentPromise ??= loadFileContent();
}

function paginate(posts: FilePost[], page: number, pageSize: number): PublicPostList {
	return {
		items: posts.slice((page - 1) * pageSize, page * pageSize),
		total: posts.length,
		page,
		pageSize,
		totalPages: Math.max(1, Math.ceil(posts.length / pageSize))
	};
}

export function createRuntimePostService(_database?: Database) {
	return {
		async listPublished(page = 1, pageSize = 12) {
			return paginate((await getFileContent()).posts, page, pageSize);
		},
		async listPublishedByCategory(slug: string, page = 1, pageSize = 12) {
			return paginate((await getFileContent()).posts.filter((post) => post.categorySlug === slug), page, pageSize);
		},
		async listPublishedByTag(slug: string, page = 1, pageSize = 12) {
			return paginate((await getFileContent()).posts.filter((post) => post.tagSlugs.includes(slug)), page, pageSize);
		},
		async listPublishedArchive() {
			return (await getFileContent()).posts.map((post) => ({
				id: post.id, title: post.title, slug: post.slug, category: post.category,
				publishedAt: post.publishedAt!, updatedAt: post.updatedAt
			}));
		},
		async getPublishedBySlug(slug: string): Promise<PublishedPostResult | null> {
			const { posts } = await getFileContent();
			const index = posts.findIndex((post) => post.slug === slug);
			if (index < 0) return null;
			const adjacent = (post?: FilePost) => post ? { title: post.title, slug: post.slug } : null;
			return { post: posts[index], redirectedFrom: null, previous: adjacent(posts[index + 1]), next: adjacent(posts[index - 1]) };
		},
		async searchPublished(query: string, limit = 12) {
			return searchFileIndex((await getFileContent()).search, query, limit);
		}
	};
}

export function createRuntimeTaxonomyService(_database?: Database) {
	return {
		async listPublishedCategories() { return (await getFileContent()).categories; },
		async listPublishedTags() { return (await getFileContent()).tags; }
	};
}

export function createRuntimeSiteConfigService(_database?: Database) {
	return {
		async get(): Promise<SiteIdentity> {
			return {
				...SITE_BASE_CONFIG,
				avatarAssetId: null,
				backgroundAssetId: null,
				adminName: '',
				adminTitle: '',
				updatedAt: new Date(0).toISOString()
			};
		}
	};
}

export function createRuntimeSitePageService(_database?: Database) {
	return {
		async getByKey(key: string, markdown: string) {
			const rendered = await renderMarkdown(markdown);
			return { key, contentMd: markdown, contentHtml: rendered.html, toc: rendered.toc, contentVersion: 0, createdAt: null, updatedAt: null };
		}
	};
}

export async function createRuntimeFriendService(_database?: Database) {
	return {
		async listPublic() { return friends; },
		close() {}
	};
}

export async function getPublicStaticPaths() {
	return (await getFileContent()).posts.map((post) => ({ params: { slug: post.slug } }));
}
