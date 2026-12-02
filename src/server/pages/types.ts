import type { TocEntry } from '../db/schema';

export interface SitePageDetail {
	key: string;
	contentMd: string;
	contentHtml: string;
	toc: TocEntry[];
	contentVersion: number;
	createdAt: string | null;
	updatedAt: string | null;
}
