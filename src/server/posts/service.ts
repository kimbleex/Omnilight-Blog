import { ValidationError } from '../auth/errors';
import type { AuthSession, RequestMetadata } from '../auth/types';
import { renderMarkdown } from '../markdown/render';
import type { CreatePostRequest, PostListQuery, UpdatePostRequest } from './contracts';
import { PostRepository } from './repository';
import { slugify } from '../../lib/slug';

export { slugify } from '../../lib/slug';

export interface PostVectorIndex {
	purgePost(postId: string, actor?: { userId: string; requestId?: string }): Promise<void>;
}

export class PostService {
	constructor(
		private readonly repository: PostRepository,
		private readonly index?: PostVectorIndex
	) {}

	getDashboardSummary() {
		return this.repository.getDashboardSummary();
	}

	listAdmin(input: PostListQuery) {
		return this.repository.listAdmin(input);
	}

	getById(postId: string) {
		return this.repository.getById(postId);
	}

	listPublished(page = 1, pageSize = 12) {
		return this.repository.listPublished(page, pageSize);
	}

	listPublishedByCategory(categorySlug: string, page = 1, pageSize = 12) {
		return this.repository.listPublishedByCategory(categorySlug, page, pageSize);
	}

	listPublishedByTag(tagSlug: string, page = 1, pageSize = 12) {
		return this.repository.listPublishedByTag(tagSlug, page, pageSize);
	}

	listPublishedArchive() {
		return this.repository.listPublishedArchive();
	}

	searchPublished(query: string, limit = 12) {
		return this.repository.searchPublished(query, limit);
	}

	getPublishedBySlug(slug: string) {
		return this.repository.getPublishedBySlug(slug);
	}

	async preview(contentMd: string) {
		return renderMarkdown(contentMd, { highlightCode: false });
	}

	async create(input: CreatePostRequest, actor: AuthSession, metadata: RequestMetadata) {
		const normalized = normalizeInput(input);
		const rendered = await renderMarkdown(normalized.contentMd, {
			highlightCode: normalized.status === 'published'
		});
		const result = await this.repository.create(normalized, rendered, {
			userId: actor.userId,
			requestId: metadata.requestId
		});
		return result.post;
	}

	async update(
		postId: string,
		input: UpdatePostRequest,
		actor: AuthSession,
		metadata: RequestMetadata
	) {
		const normalized = normalizeInput(input);
		const rendered = await renderMarkdown(normalized.contentMd, {
			highlightCode: normalized.status === 'published'
		});
		const result = await this.repository.update(postId, normalized, rendered, {
			userId: actor.userId,
			requestId: metadata.requestId
		});
		if (result.purgeIndex) {
			await this.requireIndex().purgePost(postId, {
				userId: actor.userId,
				requestId: metadata.requestId
			});
		}
		return result.post;
	}

	async publish(
		postId: string,
		contentVersion: number,
		actor: AuthSession,
		metadata: RequestMetadata
	) {
		return {
			post: await this.repository.publish(postId, contentVersion, {
				userId: actor.userId,
				requestId: metadata.requestId
			})
		};
	}

	async delete(
		postId: string,
		contentVersion: number,
		actor: AuthSession,
		metadata: RequestMetadata
	) {
		const purgeIndex = await this.repository.softDelete(postId, contentVersion, {
			userId: actor.userId,
			requestId: metadata.requestId
		});
		if (purgeIndex) {
			await this.requireIndex().purgePost(postId, {
				userId: actor.userId,
				requestId: metadata.requestId
			});
		}
	}

	private requireIndex(): PostVectorIndex {
		if (!this.index) {
			throw new Error('向量库尚未配置，无法清理这篇文章的已有向量。');
		}
		return this.index;
	}
}

function normalizeInput<T extends CreatePostRequest | UpdatePostRequest>(input: T): T {
	const normalizedSlug = slugify(input.slug || input.title);

	if (!normalizedSlug) {
		throw new ValidationError('请填写有效的 Slug。');
	}
	if (input.category && !slugify(input.category)) {
		throw new ValidationError('请填写有效的分类名称。');
	}
	if (input.tags.some((tag) => !slugify(tag))) {
		throw new ValidationError('请填写有效的标签名称。');
	}

	return {
		...input,
		title: input.title.trim(),
		slug: normalizedSlug,
		excerpt: input.excerpt?.trim() || null,
		category: input.category?.trim() || null,
		tags: input.tags.map((tag) => tag.trim()).filter(Boolean)
	};
}
