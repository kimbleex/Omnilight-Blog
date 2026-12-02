import { and, asc, countDistinct, eq, isNotNull, isNull, lte, or } from 'drizzle-orm';

import { ConflictError, NotFoundError } from '../auth/errors';
import type { Database } from '../db/client';
import {
	auditLogs,
	categories,
	postPublications,
	postPublicationTags,
	posts,
	postTags,
	tags
} from '../db/schema';
import type {
	ManagedTaxonomy,
	PublicTaxonomy,
	TaxonomyLists,
	TaxonomyOptions
} from './types';

export interface TaxonomyMutationActor {
	userId: string;
	requestId?: string;
}

const categorySelection = {
	id: categories.id,
	name: categories.name,
	slug: categories.slug
};

const tagSelection = {
	id: tags.id,
	name: tags.name,
	slug: tags.slug
};

export class TaxonomyRepository {
	constructor(private readonly database: Database) {}

	async listAdmin(): Promise<TaxonomyLists> {
		const [
			categoryRows,
			tagRows,
			workingCategoryRows,
			publishedCategoryRows,
			workingTagRows,
			publishedTagRows
		] = await Promise.all([
			this.database
				.select(categorySelection)
				.from(categories)
				.orderBy(asc(categories.name)),
			this.database
				.select(tagSelection)
				.from(tags)
				.orderBy(asc(tags.name)),
			this.database
				.select({ taxonomyId: posts.categoryId, postId: posts.id })
				.from(posts)
				.where(and(isNull(posts.deletedAt), isNotNull(posts.categoryId))),
			this.database
				.select({ taxonomyId: postPublications.categoryId, postId: posts.id })
				.from(postPublications)
				.innerJoin(posts, eq(posts.id, postPublications.postId))
				.where(and(isNull(posts.deletedAt), isNotNull(postPublications.categoryId))),
			this.database
				.select({ taxonomyId: postTags.tagId, postId: posts.id })
				.from(postTags)
				.innerJoin(posts, eq(posts.id, postTags.postId))
				.where(isNull(posts.deletedAt)),
			this.database
				.select({ taxonomyId: postPublicationTags.tagId, postId: posts.id })
				.from(postPublicationTags)
				.innerJoin(posts, eq(posts.id, postPublicationTags.postId))
				.where(isNull(posts.deletedAt))
		]);
		const categoryUsage = taxonomyUsage([...workingCategoryRows, ...publishedCategoryRows]);
		const tagUsage = taxonomyUsage([...workingTagRows, ...publishedTagRows]);

		return {
			categories: categoryRows.map((category) => ({
				...category,
				postCount: categoryUsage.get(category.id)?.size ?? 0
			})),
			tags: tagRows.map((tag) => ({
				...tag,
				postCount: tagUsage.get(tag.id)?.size ?? 0
			}))
		};
	}

	async listOptions(): Promise<TaxonomyOptions> {
		const [categoryRows, tagRows] = await Promise.all([
			this.database.select(categorySelection).from(categories).orderBy(asc(categories.name)),
			this.database.select(tagSelection).from(tags).orderBy(asc(tags.name))
		]);
		return { categories: categoryRows, tags: tagRows };
	}

	async listPublishedCategories(): Promise<PublicTaxonomy[]> {
		const rows = await this.database
			.select({
				name: categories.name,
				slug: categories.slug,
				postCount: countDistinct(posts.id)
			})
			.from(categories)
			.innerJoin(postPublications, eq(postPublications.categoryId, categories.id))
			.innerJoin(posts, eq(posts.id, postPublications.postId))
			.where(and(isNull(posts.deletedAt), lte(postPublications.publishedAt, new Date())))
			.groupBy(categories.id)
			.orderBy(asc(categories.name));

		return rows.map((row) => ({ ...row, postCount: Number(row.postCount) }));
	}

	async listPublishedTags(): Promise<PublicTaxonomy[]> {
		const rows = await this.database
			.select({
				name: tags.name,
				slug: tags.slug,
				postCount: countDistinct(posts.id)
			})
			.from(tags)
			.innerJoin(postPublicationTags, eq(postPublicationTags.tagId, tags.id))
			.innerJoin(postPublications, eq(postPublications.postId, postPublicationTags.postId))
			.innerJoin(posts, eq(posts.id, postPublications.postId))
			.where(and(isNull(posts.deletedAt), lte(postPublications.publishedAt, new Date())))
			.groupBy(tags.id)
			.orderBy(asc(tags.name));

		return rows.map((row) => ({ ...row, postCount: Number(row.postCount) }));
	}

	async createCategory(
		name: string,
		slug: string,
		actor: TaxonomyMutationActor
	): Promise<ManagedTaxonomy> {
		try {
			const id = await this.database.transaction(async (transaction) => {
				const [created] = await transaction
					.insert(categories)
					.values({ name, slug })
					.returning({ id: categories.id });
				if (!created) throw new Error('Failed to create the category.');
				await writeAudit(transaction, actor, 'category.created', 'category', created.id, {
					name,
					slug
				});
				return created.id;
			});
			return { id, name, slug, postCount: 0 };
		} catch (error) {
			throw translateUniqueViolation(error, '分类');
		}
	}

	async createTag(
		name: string,
		slug: string,
		actor: TaxonomyMutationActor
	): Promise<ManagedTaxonomy> {
		try {
			const id = await this.database.transaction(async (transaction) => {
				const [created] = await transaction
					.insert(tags)
					.values({ name, slug })
					.returning({ id: tags.id });
				if (!created) throw new Error('Failed to create the tag.');
				await writeAudit(transaction, actor, 'tag.created', 'tag', created.id, { name, slug });
				return created.id;
			});
			return { id, name, slug, postCount: 0 };
		} catch (error) {
			throw translateUniqueViolation(error, '标签');
		}
	}

	async deleteCategory(categoryId: string, actor: TaxonomyMutationActor): Promise<number> {
		return this.database.transaction(async (transaction) => {
			const [category] = await transaction
				.select({ id: categories.id, name: categories.name, slug: categories.slug })
				.from(categories)
				.where(eq(categories.id, categoryId))
				.for('update')
				.limit(1);
			if (!category) throw new NotFoundError('分类不存在。');

			const [usage] = await transaction
				.select({ value: countDistinct(posts.id) })
				.from(posts)
				.leftJoin(postPublications, eq(postPublications.postId, posts.id))
				.where(and(
					isNull(posts.deletedAt),
					or(eq(posts.categoryId, categoryId), eq(postPublications.categoryId, categoryId))
				));
			const postCount = Number(usage?.value ?? 0);
			await transaction.delete(categories).where(eq(categories.id, categoryId));
			await writeAudit(transaction, actor, 'category.deleted', 'category', categoryId, {
				name: category.name,
				slug: category.slug,
				detachedPostCount: postCount
			});
			return postCount;
		});
	}

	async deleteTag(tagId: string, actor: TaxonomyMutationActor): Promise<number> {
		return this.database.transaction(async (transaction) => {
			const [tag] = await transaction
				.select({ id: tags.id, name: tags.name, slug: tags.slug })
				.from(tags)
				.where(eq(tags.id, tagId))
				.for('update')
				.limit(1);
			if (!tag) throw new NotFoundError('标签不存在。');

			const [usage] = await transaction
				.select({ value: countDistinct(posts.id) })
				.from(posts)
				.leftJoin(postTags, eq(postTags.postId, posts.id))
				.leftJoin(postPublicationTags, eq(postPublicationTags.postId, posts.id))
				.where(and(
					isNull(posts.deletedAt),
					or(eq(postTags.tagId, tagId), eq(postPublicationTags.tagId, tagId))
				));
			const postCount = Number(usage?.value ?? 0);
			await transaction.delete(tags).where(eq(tags.id, tagId));
			await writeAudit(transaction, actor, 'tag.deleted', 'tag', tagId, {
				name: tag.name,
				slug: tag.slug,
				detachedPostCount: postCount
			});
			return postCount;
		});
	}
}

function taxonomyUsage(
	rows: Array<{ taxonomyId: string | null; postId: string }>
): Map<string, Set<string>> {
	const result = new Map<string, Set<string>>();
	for (const row of rows) {
		if (!row.taxonomyId) continue;
		const posts = result.get(row.taxonomyId) ?? new Set<string>();
		posts.add(row.postId);
		result.set(row.taxonomyId, posts);
	}
	return result;
}

async function writeAudit(
	transaction: Parameters<Parameters<Database['transaction']>[0]>[0],
	actor: TaxonomyMutationActor,
	action: string,
	entityType: string,
	entityId: string,
	metadata: Record<string, unknown>
): Promise<void> {
	await transaction.insert(auditLogs).values({
		actorUserId: actor.userId,
		action,
		entityType,
		entityId,
		requestId: actor.requestId,
		metadata
	});
}

function translateUniqueViolation(error: unknown, label: string): unknown {
	if (
		typeof error === 'object' &&
		error !== null &&
		'code' in error &&
		(error as { code?: string }).code === '23505'
	) {
		return new ConflictError(`${label}名称或 Slug 已存在。`);
	}
	return error;
}
