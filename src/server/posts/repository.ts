import {
	and,
	asc,
	count,
	desc,
	eq,
	gt,
	ilike,
	inArray,
	isNull,
	lt,
	lte,
	or,
	sql,
	type SQL
} from 'drizzle-orm';

import type { Database } from '../db/client';
import {
	auditLogs,
	categories,
	postAssets,
	postPublications,
	postPublicationTags,
	postRevisions,
	posts,
	postTags,
	slugRedirects,
	tags,
	type Post,
	type TocEntry
} from '../db/schema';
import { replacePostAssetReferences } from '../assets/references';
import { ConflictError, NotFoundError, ValidationError } from '../auth/errors';
import { getReadingStats } from '../../lib/reading';
import { createMarkdownExcerpt, createSearchSnippet } from '../../lib/search';
import type { CreatePostRequest, PostListQuery, UpdatePostRequest } from './contracts';
import type {
	ArchivePost,
	DashboardSummary,
	PostDetail,
	PostListResult,
	PostSummary,
	PublishedPostResult,
	PublicPostList,
	SearchPost
} from './types';

type DatabaseTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface RenderedPostInput {
	html: string;
	toc: TocEntry[];
}

export interface MutationActor {
	userId: string;
	requestId?: string;
}

export interface PostMutationResult {
	post: PostDetail;
	purgeIndex: boolean;
}

const summarySelection = {
	id: posts.id,
	title: posts.title,
	slug: posts.slug,
	excerpt: posts.excerpt,
	status: posts.status,
	category: categories.name,
	contentVersion: posts.contentVersion,
	indexedVersion: posts.indexedVersion,
	indexingStatus: posts.indexingStatus,
	publishedAt: posts.publishedAt,
	createdAt: posts.createdAt,
	updatedAt: posts.updatedAt
};

const detailSelection = {
	...summarySelection,
	contentMd: posts.contentMd,
	contentHtml: posts.contentHtml,
	toc: posts.toc
};

const publicSummarySelection = {
	id: posts.id,
	title: postPublications.title,
	slug: postPublications.slug,
	excerpt: postPublications.excerpt,
	status: posts.status,
	category: categories.name,
	contentVersion: postPublications.postVersion,
	indexedVersion: posts.indexedVersion,
	indexingStatus: posts.indexingStatus,
	publishedAt: postPublications.publishedAt,
	createdAt: posts.createdAt,
	updatedAt: postPublications.updatedAt,
	contentMd: postPublications.contentMd
};

const publicDetailSelection = {
	...publicSummarySelection,
	contentHtml: postPublications.contentHtml,
	toc: postPublications.toc
};

type SummaryRow = Awaited<ReturnType<PostRepository['selectSummaries']>>[number];
type DetailRow = Omit<SummaryRow, never> & Pick<Post, 'contentMd' | 'contentHtml' | 'toc'>;
type PublicDetailRow = {
	id: string;
	title: string;
	slug: string;
	excerpt: string | null;
	status: 'draft' | 'published';
	category: string | null;
	contentVersion: number;
	indexedVersion: number | null;
	indexingStatus: 'pending' | 'processing' | 'ready' | 'failed';
	publishedAt: Date | null;
	createdAt: Date;
	updatedAt: Date;
	contentMd: string;
	contentHtml: string;
	toc: TocEntry[];
};
type PublicSummaryRow = Omit<PublicDetailRow, 'contentHtml' | 'toc'>;

export class PostRepository {
	constructor(private readonly database: Database) {}

	async getDashboardSummary(): Promise<DashboardSummary> {
		const where = isNull(posts.deletedAt);
		const totals = await this.database
			.select({
				total: count(),
				drafts: sql<number>`count(*) filter (where ${posts.status} = 'draft')`.mapWith(Number),
				published: sql<number>`count(*) filter (where ${posts.status} = 'published')`.mapWith(Number)
			})
			.from(posts)
			.where(where);
		const recent = await this.selectSummaries(where, 6);

		return {
			total: Number(totals[0]?.total ?? 0),
			drafts: totals[0]?.drafts ?? 0,
			published: totals[0]?.published ?? 0,
			recent: recent.map(toSummary)
		};
	}

	async listAdmin(input: PostListQuery): Promise<PostListResult> {
		const filters: SQL[] = [isNull(posts.deletedAt)];

		if (input.status !== 'all') filters.push(eq(posts.status, input.status));
		if (input.query) {
			const pattern = `%${input.query}%`;
			filters.push(or(ilike(posts.title, pattern), ilike(posts.slug, pattern))!);
		}

		const where = and(...filters);
		const offset = (input.page - 1) * input.pageSize;
		const rows = await this.selectSummaries(where, input.pageSize, offset);
		const [totalRows, tagMap] = await Promise.all([
			this.database.select({ value: count() }).from(posts).where(where),
			this.tagsForPosts(rows.map((post) => post.id))
		]);
		const total = Number(totalRows[0]?.value ?? 0);

		return {
			items: rows.map((row) => {
				const post = toSummary(row);
				return { ...post, tags: tagMap.get(post.id) ?? [] };
			}),
			total,
			page: input.page,
			pageSize: input.pageSize,
			totalPages: Math.max(1, Math.ceil(total / input.pageSize))
		};
	}

	async getById(postId: string): Promise<PostDetail> {
		const [row] = await this.database
			.select(detailSelection)
			.from(posts)
			.leftJoin(categories, eq(posts.categoryId, categories.id))
			.where(and(eq(posts.id, postId), isNull(posts.deletedAt)))
			.limit(1);

		if (!row) throw new NotFoundError('文章不存在。');
		return this.toDetail(row);
	}

	async listPublished(page = 1, pageSize = 12): Promise<PublicPostList> {
		const now = new Date();
		const where = and(isNull(posts.deletedAt), lte(postPublications.publishedAt, now));
		const offset = (page - 1) * pageSize;
		const rows = await this.database
			.select(publicSummarySelection)
			.from(posts)
			.innerJoin(postPublications, eq(postPublications.postId, posts.id))
			.leftJoin(categories, eq(postPublications.categoryId, categories.id))
			.where(where)
			.orderBy(desc(postPublications.publishedAt), desc(posts.id))
			.limit(pageSize)
			.offset(offset);
		const totalRows = await this.database
			.select({ value: count() })
			.from(posts)
			.innerJoin(postPublications, eq(postPublications.postId, posts.id))
			.where(where);
		const total = Number(totalRows[0]?.value ?? 0);
		return this.toPublicList(rows, total, page, pageSize);
	}

	async listPublishedByCategory(
		categorySlug: string,
		page = 1,
		pageSize = 12
	): Promise<PublicPostList> {
		const now = new Date();
		const where = and(
			isNull(posts.deletedAt),
			lte(postPublications.publishedAt, now),
			eq(categories.slug, categorySlug)
		);
		const offset = (page - 1) * pageSize;
		const [rows, totalRows] = await Promise.all([
			this.database
				.select(publicSummarySelection)
				.from(posts)
				.innerJoin(postPublications, eq(postPublications.postId, posts.id))
				.innerJoin(categories, eq(postPublications.categoryId, categories.id))
				.where(where)
				.orderBy(desc(postPublications.publishedAt), desc(posts.id))
				.limit(pageSize)
				.offset(offset),
			this.database
				.select({ value: count() })
				.from(posts)
				.innerJoin(postPublications, eq(postPublications.postId, posts.id))
				.innerJoin(categories, eq(postPublications.categoryId, categories.id))
				.where(where)
		]);
		return this.toPublicList(rows, Number(totalRows[0]?.value ?? 0), page, pageSize);
	}

	async listPublishedByTag(
		tagSlug: string,
		page = 1,
		pageSize = 12
	): Promise<PublicPostList> {
		const now = new Date();
		const where = and(
			isNull(posts.deletedAt),
			lte(postPublications.publishedAt, now),
			eq(tags.slug, tagSlug)
		);
		const offset = (page - 1) * pageSize;
		const [rows, totalRows] = await Promise.all([
			this.database
				.select(publicSummarySelection)
				.from(posts)
				.innerJoin(postPublications, eq(postPublications.postId, posts.id))
				.innerJoin(postPublicationTags, eq(postPublicationTags.postId, postPublications.postId))
				.innerJoin(tags, eq(tags.id, postPublicationTags.tagId))
				.leftJoin(categories, eq(postPublications.categoryId, categories.id))
				.where(where)
				.orderBy(desc(postPublications.publishedAt), desc(posts.id))
				.limit(pageSize)
				.offset(offset),
			this.database
				.select({ value: count() })
				.from(posts)
				.innerJoin(postPublications, eq(postPublications.postId, posts.id))
				.innerJoin(postPublicationTags, eq(postPublicationTags.postId, postPublications.postId))
				.innerJoin(tags, eq(tags.id, postPublicationTags.tagId))
				.where(where)
		]);
		return this.toPublicList(rows, Number(totalRows[0]?.value ?? 0), page, pageSize);
	}

	async listPublishedArchive(): Promise<ArchivePost[]> {
		const rows = await this.database
			.select({
				id: posts.id,
				title: postPublications.title,
				slug: postPublications.slug,
				category: categories.name,
				publishedAt: postPublications.publishedAt,
				updatedAt: postPublications.updatedAt
			})
			.from(posts)
			.innerJoin(postPublications, eq(postPublications.postId, posts.id))
			.leftJoin(categories, eq(postPublications.categoryId, categories.id))
			.where(and(
				isNull(posts.deletedAt),
				lte(postPublications.publishedAt, new Date())
			))
			.orderBy(desc(postPublications.publishedAt), desc(posts.id));

		return rows.map((row) => ({
			...row,
			publishedAt: row.publishedAt!.toISOString(),
			updatedAt: row.updatedAt.toISOString()
		}));
	}

	async searchPublished(query: string, limit = 12): Promise<SearchPost[]> {
		const normalizedQuery = query.trim();
		if (!normalizedQuery) return [];

		const escapedQuery = normalizedQuery.replace(/[\\%_]/g, '\\$&');
		const pattern = `%${escapedQuery}%`;
		const prefixPattern = `${escapedQuery}%`;
		const rows = await this.database
			.select({
				id: posts.id,
				title: postPublications.title,
				slug: postPublications.slug,
				excerpt: postPublications.excerpt,
				contentMd: postPublications.contentMd,
				category: categories.name,
				publishedAt: postPublications.publishedAt
			})
			.from(posts)
			.innerJoin(postPublications, eq(postPublications.postId, posts.id))
			.leftJoin(categories, eq(postPublications.categoryId, categories.id))
			.where(and(
				isNull(posts.deletedAt),
				lte(postPublications.publishedAt, new Date()),
				or(
					ilike(postPublications.title, pattern),
					ilike(postPublications.slug, pattern),
					ilike(postPublications.excerpt, pattern),
					ilike(postPublications.contentMd, pattern),
					ilike(categories.name, pattern)
				)
			))
			.orderBy(
				sql`case
					when lower(${postPublications.title}) = lower(${normalizedQuery}) then 0
					when ${postPublications.title} ilike ${prefixPattern} then 1
					when ${postPublications.title} ilike ${pattern} then 2
					else 3
				end`,
				desc(postPublications.publishedAt),
				desc(posts.id)
			)
			.limit(Math.min(Math.max(limit, 1), 20));

		return rows.map(({ contentMd, excerpt, ...row }) => ({
			...row,
			snippet: createSearchSnippet(normalizedQuery, { excerpt, markdown: contentMd }),
			publishedAt: row.publishedAt!.toISOString()
		}));
	}

	async getPublishedBySlug(
		slug: string
	): Promise<PublishedPostResult | null> {
		const publishedFilter = and(
			isNull(posts.deletedAt),
			lte(postPublications.publishedAt, new Date())
		);
		let [row] = await this.database
			.select(publicDetailSelection)
			.from(posts)
			.innerJoin(postPublications, eq(postPublications.postId, posts.id))
			.leftJoin(categories, eq(postPublications.categoryId, categories.id))
			.where(and(eq(postPublications.slug, slug), publishedFilter))
			.limit(1);

		if (row) {
			return {
				post: await this.toPublishedDetail(row),
				redirectedFrom: null,
				...(await this.getAdjacentPublished(row.id, row.publishedAt))
			};
		}

		[row] = await this.database
			.select(publicDetailSelection)
			.from(slugRedirects)
			.innerJoin(posts, eq(slugRedirects.postId, posts.id))
			.innerJoin(postPublications, eq(postPublications.postId, posts.id))
			.leftJoin(categories, eq(postPublications.categoryId, categories.id))
			.where(and(eq(slugRedirects.oldSlug, slug), publishedFilter))
			.limit(1);

		return row ? {
			post: await this.toPublishedDetail(row),
			redirectedFrom: slug,
			...(await this.getAdjacentPublished(row.id, row.publishedAt))
		} : null;
	}

	private async getAdjacentPublished(postId: string, publishedAt: Date | null): Promise<Pick<PublishedPostResult, 'previous' | 'next'>> {
		if (!publishedAt) return { previous: null, next: null };
		const now = new Date();
		const published = and(
			isNull(posts.deletedAt),
			lte(postPublications.publishedAt, now)
		);
		const selection = { title: postPublications.title, slug: postPublications.slug };
		const [previousRows, nextRows] = await Promise.all([
			this.database
				.select(selection)
				.from(posts)
				.innerJoin(postPublications, eq(postPublications.postId, posts.id))
				.where(and(
					published,
					or(
						gt(postPublications.publishedAt, publishedAt),
						and(eq(postPublications.publishedAt, publishedAt), gt(posts.id, postId))
					)
				))
				.orderBy(asc(postPublications.publishedAt), asc(posts.id))
				.limit(1),
			this.database
				.select(selection)
				.from(posts)
				.innerJoin(postPublications, eq(postPublications.postId, posts.id))
				.where(and(
					published,
					or(
						lt(postPublications.publishedAt, publishedAt),
						and(eq(postPublications.publishedAt, publishedAt), lt(posts.id, postId))
					)
				))
				.orderBy(desc(postPublications.publishedAt), desc(posts.id))
				.limit(1)
		]);

		return { previous: previousRows[0] ?? null, next: nextRows[0] ?? null };
	}

	async create(
		input: CreatePostRequest,
		rendered: RenderedPostInput,
		actor: MutationActor
	): Promise<PostMutationResult> {
		try {
			const postId = await this.database.transaction(async (transaction) => {
				await assertSlugAvailable(transaction, input.slug);
				const categoryId = await resolveCategory(transaction, input.category);
				const [created] = await transaction
					.insert(posts)
					.values({
						title: input.title,
						slug: input.slug,
						excerpt: input.excerpt,
						categoryId,
						status: 'draft',
						contentMd: input.contentMd,
						contentHtml: rendered.html,
						toc: rendered.toc,
						publishedAt: null,
						indexingStatus: 'ready'
					})
					.returning({ id: posts.id, contentVersion: posts.contentVersion });

				if (!created) throw new Error('Failed to create the post.');
				await replaceTags(transaction, created.id, input.tags);
				await replacePostAssetReferences(transaction, created.id, input.contentMd);
				await writePostAudit(transaction, actor, 'post.created', created.id, {
					status: 'draft',
					slug: input.slug
				});

				return created.id;
			});

			return { post: await this.getById(postId), purgeIndex: false };
		} catch (error) {
			throw translateUniqueViolation(error);
		}
	}

	async update(
		postId: string,
		input: UpdatePostRequest,
		rendered: RenderedPostInput,
		actor: MutationActor
	): Promise<PostMutationResult> {
		try {
			const purgeIndex = await this.database.transaction(async (transaction) => {
				const [current] = await transaction
					.select()
					.from(posts)
					.where(and(eq(posts.id, postId), isNull(posts.deletedAt)))
					.for('update')
					.limit(1);

				if (!current) throw new NotFoundError('文章不存在。');
				if (current.contentVersion !== input.contentVersion) {
					throw new ConflictError('文章已在其他位置更新，请刷新后再保存。');
				}

				if (current.slug !== input.slug) {
					await assertSlugAvailable(transaction, input.slug, postId);
				}

				await transaction
					.insert(postRevisions)
					.values({
						postId,
						version: current.contentVersion,
						title: current.title,
						excerpt: current.excerpt,
						contentMd: current.contentMd
					})
					.onConflictDoNothing();

				const categoryId = await resolveCategory(transaction, input.category);
				const nextVersion = current.contentVersion + 1;
				const shouldUnpublish = current.status === 'published' && input.status === 'draft';
				const shouldRemoveIndex = shouldUnpublish && Boolean(current.indexedVersion);
				const nextStatus = shouldUnpublish ? 'draft' : current.status;
				const indexingStatus =
					nextStatus === 'published' || shouldRemoveIndex
						? 'pending'
						: 'ready';
				const [updated] = await transaction
					.update(posts)
					.set({
						title: input.title,
						slug: input.slug,
						excerpt: input.excerpt,
						categoryId,
						status: nextStatus,
						contentMd: input.contentMd,
						contentHtml: rendered.html,
						toc: rendered.toc,
						contentVersion: nextVersion,
						publishedAt: current.publishedAt,
						indexingStatus
					})
					.where(and(eq(posts.id, postId), eq(posts.contentVersion, input.contentVersion)))
					.returning({ id: posts.id });

				if (!updated) throw new ConflictError('文章已在其他位置更新，请刷新后再保存。');
				await replaceTags(transaction, postId, input.tags);
				await replacePostAssetReferences(transaction, postId, input.contentMd);
				if (shouldUnpublish) {
					await transaction.delete(postPublications).where(eq(postPublications.postId, postId));
				}
				await writePostAudit(transaction, actor, 'post.updated', postId, {
					fromStatus: current.status,
					toStatus: nextStatus,
					version: nextVersion,
					indexRemovalRequested: shouldRemoveIndex
				});
				return shouldRemoveIndex;
			});

			return { post: await this.getById(postId), purgeIndex };
		} catch (error) {
			throw translateUniqueViolation(error);
		}
	}

	async publish(
		postId: string,
		contentVersion: number,
		actor: MutationActor
	): Promise<PostDetail> {
		try {
			await this.database.transaction(async (transaction) => {
				const [post] = await transaction
					.select()
					.from(posts)
					.where(and(eq(posts.id, postId), isNull(posts.deletedAt)))
					.for('update')
					.limit(1);

				if (!post) throw new NotFoundError('文章不存在。');
				if (post.contentVersion !== contentVersion) {
					throw new ConflictError('文章已在其他位置更新，请重新保存后再发布。');
				}

				const [previous] = await transaction
					.select()
					.from(postPublications)
					.where(eq(postPublications.postId, postId))
					.limit(1);
				const publishedAt = previous?.publishedAt ?? post.publishedAt ?? new Date();

				const [slugOwner] = await transaction
					.select({ postId: postPublications.postId })
					.from(postPublications)
					.where(eq(postPublications.slug, post.slug))
					.limit(1);
				if (slugOwner && slugOwner.postId !== post.id) {
					throw new ConflictError('这个 Slug 已被其他已发布文章使用。');
				}

				const [redirectOwner] = await transaction
					.select({ postId: slugRedirects.postId })
					.from(slugRedirects)
					.where(eq(slugRedirects.oldSlug, post.slug))
					.limit(1);
				if (redirectOwner && redirectOwner.postId !== post.id) {
					throw new ConflictError('这个 Slug 已被其他文章的历史链接使用。');
				}
				if (redirectOwner) {
					await transaction.delete(slugRedirects).where(eq(slugRedirects.oldSlug, post.slug));
				}

				if (previous && previous.slug !== post.slug) {
					await transaction
						.insert(slugRedirects)
						.values({ oldSlug: previous.slug, postId: post.id })
						.onConflictDoUpdate({ target: slugRedirects.oldSlug, set: { postId: post.id } });
				}

				await transaction
					.insert(postPublications)
					.values({
						postId: post.id,
						postVersion: post.contentVersion,
						slug: post.slug,
						title: post.title,
						excerpt: post.excerpt,
						categoryId: post.categoryId,
						contentMd: post.contentMd,
						contentHtml: post.contentHtml,
						toc: post.toc,
						publishedAt,
						updatedAt: new Date()
					})
					.onConflictDoUpdate({
						target: postPublications.postId,
						set: {
							postVersion: post.contentVersion,
							slug: post.slug,
							title: post.title,
							excerpt: post.excerpt,
							categoryId: post.categoryId,
							contentMd: post.contentMd,
							contentHtml: post.contentHtml,
							toc: post.toc,
							publishedAt,
							updatedAt: new Date()
						}
					});

				await transaction.delete(postPublicationTags).where(eq(postPublicationTags.postId, post.id));
				const currentTags = await transaction
					.select({ tagId: postTags.tagId })
					.from(postTags)
					.where(eq(postTags.postId, post.id));
				if (currentTags.length > 0) {
					await transaction.insert(postPublicationTags).values(
						currentTags.map(({ tagId }) => ({ postId: post.id, tagId }))
					);
				}

				await transaction
					.update(posts)
					.set({
						status: 'published',
						publishedAt,
						indexingStatus: post.indexedVersion === contentVersion ? 'ready' : 'pending'
					})
					.where(and(eq(posts.id, post.id), eq(posts.contentVersion, contentVersion)));
				await writePostAudit(
					transaction,
					actor,
					previous ? 'post.republished' : 'post.published',
					post.id,
					{ version: contentVersion, slug: post.slug }
				);
			});

			return this.getById(postId);
		} catch (error) {
			throw translateUniqueViolation(error);
		}
	}

	async softDelete(postId: string, contentVersion: number, actor: MutationActor): Promise<boolean> {
		return this.database.transaction(async (transaction) => {
			const [current] = await transaction
				.select()
				.from(posts)
				.where(and(eq(posts.id, postId), isNull(posts.deletedAt)))
				.for('update')
				.limit(1);

			if (!current) throw new NotFoundError('文章不存在。');
			if (current.contentVersion !== contentVersion) {
				throw new ConflictError('文章已在其他位置更新，请刷新后再删除。');
			}

			await transaction
				.insert(postRevisions)
				.values({
					postId,
					version: current.contentVersion,
					title: current.title,
					excerpt: current.excerpt,
					contentMd: current.contentMd
				})
				.onConflictDoNothing();
			await transaction
				.update(posts)
				.set({
					deletedAt: new Date(),
					contentVersion: current.contentVersion + 1,
					indexingStatus: current.indexedVersion ? 'pending' : 'ready'
				})
				.where(and(eq(posts.id, postId), eq(posts.contentVersion, contentVersion)));
			await transaction.delete(postAssets).where(eq(postAssets.postId, postId));
			await transaction.delete(postPublications).where(eq(postPublications.postId, postId));
			await writePostAudit(transaction, actor, 'post.deleted', postId, {
				slug: current.slug,
				version: current.contentVersion + 1
			});
			return Boolean(current.indexedVersion);
		});
	}

	async selectSummaries(
		where: SQL | undefined,
		limit: number,
		offset = 0,
		ordering: SQL = desc(posts.updatedAt)
	) {
		return this.database
			.select(summarySelection)
			.from(posts)
			.leftJoin(categories, eq(posts.categoryId, categories.id))
			.where(where)
			.orderBy(ordering, desc(posts.id))
			.limit(limit)
			.offset(offset);
	}

	private async toDetail(row: DetailRow): Promise<PostDetail> {
		const tagsByPost = await this.tagsForPosts([row.id]);
		return {
			...toSummary(row),
			contentMd: row.contentMd,
			contentHtml: row.contentHtml,
			toc: row.toc,
			tags: tagsByPost.get(row.id) ?? []
		};
	}

	private async toPublishedDetail(row: PublicDetailRow): Promise<PostDetail> {
		const tagsByPost = await this.publishedTagsForPosts([row.id]);
		return {
			...toSummary(row),
			contentMd: row.contentMd,
			contentHtml: row.contentHtml,
			toc: row.toc,
			tags: tagsByPost.get(row.id) ?? []
		};
	}

	private async toPublicList(
		rows: PublicSummaryRow[],
		total: number,
		page: number,
		pageSize: number
	): Promise<PublicPostList> {
		const summaries = rows.map(({ contentMd, ...row }) => {
			const summary = toSummary(row);
			return {
				...summary,
				excerpt: summary.excerpt || createMarkdownExcerpt(contentMd) || null,
				...getReadingStats(contentMd)
			};
		});
		const tagMap = await this.publishedTagsForPosts(summaries.map((post) => post.id));
		return {
			items: summaries.map((post) => ({ ...post, tags: tagMap.get(post.id) ?? [] })),
			total,
			page,
			pageSize,
			totalPages: Math.max(1, Math.ceil(total / pageSize))
		};
	}

	private async tagsForPosts(postIds: string[]): Promise<Map<string, string[]>> {
		const result = new Map<string, string[]>();
		if (postIds.length === 0) return result;

		const rows = await this.database
			.select({ postId: postTags.postId, name: tags.name })
			.from(postTags)
			.innerJoin(tags, eq(postTags.tagId, tags.id))
			.where(inArray(postTags.postId, postIds))
			.orderBy(tags.name);

		for (const row of rows) {
			const values = result.get(row.postId) ?? [];
			values.push(row.name);
			result.set(row.postId, values);
		}
		return result;
	}

	private async publishedTagsForPosts(postIds: string[]): Promise<Map<string, string[]>> {
		const result = new Map<string, string[]>();
		if (postIds.length === 0) return result;

		const rows = await this.database
			.select({ postId: postPublicationTags.postId, name: tags.name })
			.from(postPublicationTags)
			.innerJoin(tags, eq(postPublicationTags.tagId, tags.id))
			.where(inArray(postPublicationTags.postId, postIds))
			.orderBy(tags.name);

		for (const row of rows) {
			const values = result.get(row.postId) ?? [];
			values.push(row.name);
			result.set(row.postId, values);
		}

		return result;
	}
}

function toSummary(row: SummaryRow): PostSummary {
	return {
		...row,
		publishedAt: row.publishedAt?.toISOString() ?? null,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString()
	};
}

async function assertSlugAvailable(
	transaction: DatabaseTransaction,
	slug: string,
	postId?: string
): Promise<void> {
	const currentPost = await transaction
		.select({ id: posts.id })
		.from(posts)
		.where(and(eq(posts.slug, slug), isNull(posts.deletedAt)))
		.limit(1);
	const redirect = await transaction
		.select({ postId: slugRedirects.postId })
		.from(slugRedirects)
		.where(eq(slugRedirects.oldSlug, slug))
		.limit(1);

	if (currentPost[0] && currentPost[0].id !== postId) {
		throw new ConflictError('这个 Slug 已被其他文章使用。');
	}
	if (redirect[0] && redirect[0].postId !== postId) {
		throw new ConflictError('这个 Slug 已被历史链接使用。');
	}

	const publication = await transaction
		.select({ postId: postPublications.postId })
		.from(postPublications)
		.where(eq(postPublications.slug, slug))
		.limit(1);
	if (publication[0] && publication[0].postId !== postId) {
		throw new ConflictError('这个 Slug 已被其他已发布文章使用。');
	}
}

async function resolveCategory(
	transaction: DatabaseTransaction,
	name: string | null
): Promise<string | null> {
	if (!name) return null;
	const slug = slugify(name);
	const [category] = await transaction
		.select({ id: categories.id })
		.from(categories)
		.where(eq(categories.slug, slug))
		.limit(1);
	if (!category) throw new ValidationError('所选分类不存在，请刷新编辑页面后重试。');
	return category.id;
}

async function replaceTags(
	transaction: DatabaseTransaction,
	postId: string,
	names: string[]
): Promise<void> {
	await transaction.delete(postTags).where(eq(postTags.postId, postId));
	if (names.length === 0) return;

	const tagIds: string[] = [];
	for (const name of names) {
		const slug = slugify(name);
		const [tag] = await transaction
			.select({ id: tags.id })
			.from(tags)
			.where(eq(tags.slug, slug))
			.limit(1);
		if (!tag) throw new ValidationError(`标签“${name}”不存在，请刷新编辑页面后重试。`);
		tagIds.push(tag.id);
	}

	if (tagIds.length > 0) {
		await transaction
			.insert(postTags)
			.values(tagIds.map((tagId) => ({ postId, tagId })))
			.onConflictDoNothing();
	}
}

async function writePostAudit(
	transaction: DatabaseTransaction,
	actor: MutationActor,
	action: string,
	postId: string,
	metadata: Record<string, unknown>
): Promise<void> {
	await transaction.insert(auditLogs).values({
		actorUserId: actor.userId,
		action,
		entityType: 'post',
		entityId: postId,
		requestId: actor.requestId,
		metadata
	});
}

function slugify(value: string): string {
	return value
		.normalize('NFKC')
		.toLocaleLowerCase('en-US')
		.replace(/[^\p{Letter}\p{Number}]+/gu, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 160);
}

function translateUniqueViolation(error: unknown): unknown {
	if (
		typeof error === 'object' &&
		error !== null &&
		'code' in error &&
		(error as { code?: string }).code === '23505'
	) {
		return new ConflictError('Slug、分类或标签与现有内容冲突。');
	}
	return error;
}
