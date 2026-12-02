import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ConflictError, NotFoundError } from '../src/server/auth/errors';
import type { AuthSession } from '../src/server/auth/types';
import { createDatabaseConnection, type DatabaseConnection } from '../src/server/db/client';
import { authUsers } from '../src/server/db/schema';
import { loadLocalEnvironment, localDatabaseUrl } from '../src/server/db/scripts/config';
import { IndexingRepository } from '../src/server/indexing/repository';
import { IndexingService } from '../src/server/indexing/service';
import type { VectorRecord } from '../src/server/indexing/types';
import { PostRepository } from '../src/server/posts/repository';
import { PostService } from '../src/server/posts/service';
import { TaxonomyRepository } from '../src/server/taxonomies/repository';
import { TaxonomyService } from '../src/server/taxonomies/service';

describe('database-backed publishing and manual indexing', () => {
	let connection: DatabaseConnection;
	let service: PostService;
	let indexing: IndexingService;
	let taxonomies: TaxonomyService;
	let actor: AuthSession;
	let categoryId: string;
	let tagId: string;
	let categorySlug: string;
	let tagSlug: string;
	const vectors = new Map<string, VectorRecord>();
	const suffix = crypto.randomUUID();
	const requestPrefix = `post-test-${suffix}`;
	const initialSlug = `post-test-${suffix}`;
	const publishedSlug = `${initialSlug}-published`;
	const categoryName = `Category ${suffix}`;
	const tagName = `Tag ${suffix}`;

	beforeAll(async () => {
		loadLocalEnvironment();
		connection = createDatabaseConnection(localDatabaseUrl(), { maxConnections: 1 });
		indexing = new IndexingService(
			new IndexingRepository(connection.db),
			{
				model: 'integration-test-embedding',
				embedDocuments: async (texts) => texts.map(() => Array.from({ length: 768 }, () => 0.01))
			},
			{
				upsert: async (records) => {
					for (const record of records) vectors.set(record.id, record);
					return { mutationId: 'upsert' };
				},
				deleteByIds: async (ids) => {
					for (const id of ids) vectors.delete(id);
					return { mutationId: 'delete' };
				},
				getExistingIds: async (ids) => new Set(ids.filter((id) => vectors.has(id)))
			}
		);
		service = new PostService(new PostRepository(connection.db), indexing);
		taxonomies = new TaxonomyService(new TaxonomyRepository(connection.db));
		const [user] = await connection.db
			.insert(authUsers)
			.values({ displayName: `Post test ${suffix}`, role: 't1' })
			.returning({ id: authUsers.id });
		if (!user) throw new Error('Failed to create the post test actor.');
		actor = {
			userId: user.id,
			displayName: `Post test ${suffix}`,
			role: 't1',
			authVersion: 1,
			sessionId: crypto.randomUUID(),
			authTokenId: crypto.randomUUID(),
			expiresAt: new Date('2035-01-01T00:00:00.000Z')
		};
		const [category, tag] = await Promise.all([
			taxonomies.createCategory(
				{ name: categoryName },
				actor,
				{ requestId: `${requestPrefix}-create-category` }
			),
			taxonomies.createTag(
				{ name: tagName },
				actor,
				{ requestId: `${requestPrefix}-create-tag` }
			)
		]);
		categoryId = category.id;
		tagId = tag.id;
		categorySlug = category.slug;
		tagSlug = tag.slug;
	});

	afterAll(async () => {
		await connection.client`DELETE FROM audit_logs WHERE request_id LIKE ${`${requestPrefix}%`}`;
		await connection.client`DELETE FROM posts WHERE slug IN (${initialSlug}, ${publishedSlug})`;
		await connection.client`DELETE FROM categories WHERE name = ${categoryName}`;
		await connection.client`DELETE FROM tags WHERE name = ${tagName}`;
		await connection.client`DELETE FROM auth_users WHERE id = ${actor.userId}`;
		await connection.close();
	});

	it('publishes immediately and keeps vector updates under explicit administrator control', async () => {
		const created = await service.create(
			{
				title: 'Post integration draft',
				slug: initialSlug,
				excerpt: 'Draft excerpt',
				category: categoryName,
				tags: [tagName],
				contentMd: '## Draft\n\nInitial content.',
				status: 'draft'
			},
			actor,
			{ requestId: `${requestPrefix}-create` }
		);
		expect(await service.getPublishedBySlug(initialSlug)).toBeNull();

		const savedForPublish = await service.update(
			created.id,
			{
				title: created.title,
				slug: initialSlug,
				excerpt: null,
				category: categoryName,
				tags: [tagName],
				contentMd: '## Published\n\nFallback summary from the article body.',
				status: 'published',
				contentVersion: created.contentVersion
			},
			actor,
			{ requestId: `${requestPrefix}-save-before-publish` }
		);
		const publishOnlyService = new PostService(new PostRepository(connection.db));
		const firstPublication = await publishOnlyService.publish(
			created.id,
			savedForPublish.contentVersion,
			actor,
			{ requestId: `${requestPrefix}-publish` }
		);
		expect(firstPublication.post.status).toBe('published');
		expect(firstPublication.post.indexedVersion).toBeNull();
		expect(firstPublication.post.indexingStatus).toBe('pending');
		expect(vectors.size).toBe(0);
		expect((await service.getPublishedBySlug(initialSlug))?.post.title).toBe(created.title);

		const firstIndex = await indexing.indexPost(created.id);
		expect(firstIndex.chunkCount).toBeGreaterThan(0);
		expect(vectors.size).toBe(firstIndex.chunkCount);
		expect((await service.getById(created.id)).indexingStatus).toBe('ready');
		const chunksBeforeFailedReindex = await connection.client<{
			vector_id: string;
			indexed_at: Date | null;
		}[]>`
			SELECT vector_id, indexed_at
			FROM content_chunks
			WHERE post_id = ${created.id}
			ORDER BY chunk_index
		`;
		const failingReindex = new IndexingService(
			new IndexingRepository(connection.db),
			{
				model: 'integration-test-embedding',
				embedDocuments: async () => { throw new Error('embedding unavailable'); }
			},
			{
				upsert: async () => ({ mutationId: null }),
				deleteByIds: async () => ({ mutationId: null }),
				getExistingIds: async () => new Set()
			}
		);
		await expect(failingReindex.indexPost(created.id)).rejects.toThrow('embedding unavailable');
		expect((await service.getById(created.id)).indexingStatus).toBe('ready');
		const chunksAfterFailedReindex = await connection.client<{
			vector_id: string;
			indexed_at: Date | null;
		}[]>`
			SELECT vector_id, indexed_at
			FROM content_chunks
			WHERE post_id = ${created.id}
			ORDER BY chunk_index
		`;
		expect(chunksAfterFailedReindex).toEqual(chunksBeforeFailedReindex);
		expect(chunksAfterFailedReindex.every((chunk) => chunk.indexed_at !== null)).toBe(true);

		const savedNewVersion = await service.update(
			created.id,
			{
				title: 'Updated working title',
				slug: publishedSlug,
				excerpt: null,
				category: categoryName,
				tags: [tagName],
				contentMd: '## Updated\n\nNew public content after republishing.',
				status: 'published',
				contentVersion: firstPublication.post.contentVersion
			},
			actor,
			{ requestId: `${requestPrefix}-working-update` }
		);
		expect((await service.getPublishedBySlug(initialSlug))?.post.title).toBe(created.title);

		const republished = await publishOnlyService.publish(
			created.id,
			savedNewVersion.contentVersion,
			actor,
			{ requestId: `${requestPrefix}-republish` }
		);
		expect(republished.post.title).toBe('Updated working title');
		expect(republished.post.indexedVersion).toBe(firstIndex.postVersion);
		expect(republished.post.indexingStatus).toBe('pending');
		expect((await service.getPublishedBySlug(publishedSlug))?.post.title).toBe('Updated working title');

		const management = await indexing.list({ query: suffix, status: 'all', page: 1, pageSize: 20 });
		expect(management.items[0]?.state).toBe('stale');
		const updatedIndex = await indexing.indexPost(created.id);
		expect(updatedIndex.postVersion).toBe(republished.post.contentVersion);
		expect(vectors.size).toBe(updatedIndex.chunkCount);
		expect((await service.getById(created.id)).indexingStatus).toBe('ready');

		const redirected = await service.getPublishedBySlug(initialSlug);
		expect(redirected?.redirectedFrom).toBe(initialSlug);
		expect((await service.listPublishedArchive()).some((post) => post.slug === publishedSlug)).toBe(true);
		expect((await service.searchPublished('Updated working')).some((post) => post.slug === publishedSlug)).toBe(true);
		const adminList = await service.listAdmin({ query: suffix, status: 'all', page: 1, pageSize: 20 });
		expect(adminList.items.find((post) => post.id === created.id)?.tags).toEqual([tagName]);
		const managedTaxonomies = await taxonomies.listAdmin();
		expect(managedTaxonomies.categories.find((item) => item.id === categoryId)?.postCount).toBe(1);
		expect(managedTaxonomies.tags.find((item) => item.id === tagId)?.postCount).toBe(1);
		expect((await taxonomies.listPublishedCategories()).some((item) => item.slug === categorySlug)).toBe(true);
		expect((await taxonomies.listPublishedTags()).some((item) => item.slug === tagSlug)).toBe(true);
		expect((await service.listPublishedByCategory(categorySlug, 1, 20)).items).toHaveLength(1);
		expect((await service.listPublishedByTag(tagSlug, 1, 20)).items).toHaveLength(1);

		await expect(service.update(
			created.id,
			{
				title: created.title,
				slug: publishedSlug,
				excerpt: created.excerpt,
				category: categoryName,
				tags: [tagName],
				contentMd: 'stale',
				status: 'draft',
				contentVersion: created.contentVersion
			},
			actor,
			{ requestId: `${requestPrefix}-stale` }
		)).rejects.toBeInstanceOf(ConflictError);

		await taxonomies.deleteCategory(categoryId, actor, {
			requestId: `${requestPrefix}-delete-category`
		});
		await taxonomies.deleteTag(tagId, actor, {
			requestId: `${requestPrefix}-delete-tag`
		});
		const detachedWorkingPost = await service.getById(created.id);
		const detachedPublication = await service.getPublishedBySlug(publishedSlug);
		expect(detachedWorkingPost.category).toBeNull();
		expect(detachedWorkingPost.tags).toEqual([]);
		expect(detachedPublication?.post.category).toBeNull();
		expect(detachedPublication?.post.tags).toEqual([]);
		expect((await service.listPublishedByCategory(categorySlug, 1, 20)).items).toHaveLength(0);
		expect((await service.listPublishedByTag(tagSlug, 1, 20)).items).toHaveLength(0);

		await service.delete(
			republished.post.id,
			republished.post.contentVersion,
			actor,
			{ requestId: `${requestPrefix}-delete` }
		);
		expect(vectors.size).toBe(0);
		await expect(service.getById(republished.post.id)).rejects.toBeInstanceOf(NotFoundError);
		expect(await service.getPublishedBySlug(publishedSlug)).toBeNull();
	});
});
