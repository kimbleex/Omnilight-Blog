import { and, eq } from 'drizzle-orm';

import { ConflictError } from '../auth/errors';
import { replaceSitePageAssetReferences } from '../assets/references';
import type { Database } from '../db/client';
import { auditLogs, sitePages } from '../db/schema';
import type { TocEntry } from '../db/schema';
import type { SitePageDetail } from './types';

interface RenderedPageInput {
	html: string;
	toc: TocEntry[];
}

interface MutationActor {
	userId: string;
	requestId?: string;
}

const pageSelection = {
	key: sitePages.pageKey,
	contentMd: sitePages.contentMd,
	contentHtml: sitePages.contentHtml,
	toc: sitePages.toc,
	contentVersion: sitePages.contentVersion,
	createdAt: sitePages.createdAt,
	updatedAt: sitePages.updatedAt
};

export class SitePageRepository {
	constructor(private readonly database: Database) {}

	async getByKey(pageKey: string): Promise<SitePageDetail | null> {
		const [page] = await this.database
			.select(pageSelection)
			.from(sitePages)
			.where(eq(sitePages.pageKey, pageKey))
			.limit(1);

		return page ? serializePage(page) : null;
	}

	async save(
		pageKey: string,
		contentMd: string,
		contentVersion: number,
		rendered: RenderedPageInput,
		actor: MutationActor
	): Promise<SitePageDetail> {
		await this.database.transaction(async (transaction) => {
			if (contentVersion === 0) {
				const [created] = await transaction
					.insert(sitePages)
					.values({
						pageKey,
						contentMd,
						contentHtml: rendered.html,
						toc: rendered.toc
					})
					.onConflictDoNothing()
					.returning({ contentVersion: sitePages.contentVersion });

				if (!created) throw pageConflict();
				await replaceSitePageAssetReferences(transaction, pageKey, contentMd);
				await writeAudit(transaction, actor, pageKey, created.contentVersion);
				return;
			}

			const [updated] = await transaction
				.update(sitePages)
				.set({
					contentMd,
					contentHtml: rendered.html,
					toc: rendered.toc,
					contentVersion: contentVersion + 1,
					updatedAt: new Date()
				})
				.where(and(
					eq(sitePages.pageKey, pageKey),
					eq(sitePages.contentVersion, contentVersion)
				))
				.returning({ contentVersion: sitePages.contentVersion });

			if (!updated) throw pageConflict();
			await replaceSitePageAssetReferences(transaction, pageKey, contentMd);
			await writeAudit(transaction, actor, pageKey, updated.contentVersion);
		});

		const saved = await this.getByKey(pageKey);
		if (!saved) throw new Error('Failed to save the site page.');
		return saved;
	}
}

type PageRow = {
	key: string;
	contentMd: string;
	contentHtml: string;
	toc: TocEntry[];
	contentVersion: number;
	createdAt: Date;
	updatedAt: Date;
};

function serializePage(page: PageRow): SitePageDetail {
	return {
		...page,
		createdAt: page.createdAt.toISOString(),
		updatedAt: page.updatedAt.toISOString()
	};
}

function pageConflict(): ConflictError {
	return new ConflictError('About 页面已在其他位置更新，请刷新后再保存。');
}

type DatabaseTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

async function writeAudit(
	transaction: DatabaseTransaction,
	actor: MutationActor,
	pageKey: string,
	contentVersion: number
): Promise<void> {
	await transaction.insert(auditLogs).values({
		actorUserId: actor.userId,
		action: 'site_page.updated',
		entityType: 'site_page',
		requestId: actor.requestId,
		metadata: { pageKey, contentVersion }
	});
}
