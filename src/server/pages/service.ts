import type { AuthSession, RequestMetadata } from '../auth/types';
import { renderMarkdown } from '../markdown/render';
import type { UpdateSitePageRequest } from './contracts';
import { SitePageRepository } from './repository';
import type { SitePageDetail } from './types';

export const ABOUT_PAGE_KEY = 'about';

export class SitePageService {
	constructor(private readonly repository: SitePageRepository) {}

	async getByKey(pageKey: string, fallbackMarkdown: string): Promise<SitePageDetail> {
		const page = await this.repository.getByKey(pageKey);
		if (page) return page;

		const rendered = await renderMarkdown(fallbackMarkdown);
		return {
			key: pageKey,
			contentMd: fallbackMarkdown,
			contentHtml: rendered.html,
			toc: rendered.toc,
			contentVersion: 0,
			createdAt: null,
			updatedAt: null
		};
	}

	async update(
		pageKey: string,
		input: UpdateSitePageRequest,
		actor: AuthSession,
		metadata: RequestMetadata
	): Promise<SitePageDetail> {
		const rendered = await renderMarkdown(input.contentMd);
		return this.repository.save(
			pageKey,
			input.contentMd,
			input.contentVersion,
			rendered,
			{ userId: actor.userId, requestId: metadata.requestId }
		);
	}
}
