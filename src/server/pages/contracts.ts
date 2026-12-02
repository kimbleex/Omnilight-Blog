import { z } from 'zod';

export const MAX_SITE_PAGE_REQUEST_BYTES = 4 * 1024 * 1024;

export const updateSitePageRequestSchema = z.object({
	contentMd: z.string().max(1_000_000, 'Markdown 内容不能超过 1 MB。'),
	contentVersion: z.number().int().nonnegative()
});

export type UpdateSitePageRequest = z.infer<typeof updateSitePageRequestSchema>;
