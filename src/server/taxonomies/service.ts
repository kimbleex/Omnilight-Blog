import { ValidationError } from '../auth/errors';
import type { AuthSession, RequestMetadata } from '../auth/types';
import type { CreateTaxonomyRequest } from './contracts';
import { TaxonomyRepository } from './repository';
import type { TaxonomyOptions } from './types';

export class TaxonomyService {
	constructor(private readonly repository: TaxonomyRepository) {}

	listAdmin() {
		return this.repository.listAdmin();
	}

	async listOptions(): Promise<TaxonomyOptions> {
		return this.repository.listOptions();
	}

	listPublishedCategories() {
		return this.repository.listPublishedCategories();
	}

	listPublishedTags() {
		return this.repository.listPublishedTags();
	}

	createCategory(input: CreateTaxonomyRequest, actor: AuthSession, metadata: RequestMetadata) {
		const normalized = normalizeName(input.name);
		return this.repository.createCategory(normalized.name, normalized.slug, {
			userId: actor.userId,
			requestId: metadata.requestId
		});
	}

	createTag(input: CreateTaxonomyRequest, actor: AuthSession, metadata: RequestMetadata) {
		const normalized = normalizeName(input.name);
		return this.repository.createTag(normalized.name, normalized.slug, {
			userId: actor.userId,
			requestId: metadata.requestId
		});
	}

	deleteCategory(categoryId: string, actor: AuthSession, metadata: RequestMetadata) {
		return this.repository.deleteCategory(categoryId, {
			userId: actor.userId,
			requestId: metadata.requestId
		});
	}

	deleteTag(tagId: string, actor: AuthSession, metadata: RequestMetadata) {
		return this.repository.deleteTag(tagId, {
			userId: actor.userId,
			requestId: metadata.requestId
		});
	}
}

function normalizeName(value: string): { name: string; slug: string } {
	const name = value.trim();
	const slug = name
		.normalize('NFKC')
		.toLocaleLowerCase('en-US')
		.replace(/[^\p{Letter}\p{Number}]+/gu, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 160);
	if (!slug) throw new ValidationError('名称必须包含字母或数字。');
	return { name, slug };
}
