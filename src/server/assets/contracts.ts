import { z } from 'zod';

export const assetListQuerySchema = z.object({
	query: z.string().trim().max(100).default(''),
	binding: z.enum(['all', 'bound', 'unbound']).default('all'),
	kind: z.enum(['all', 'image', 'video', 'audio', 'file']).default('all'),
	page: z.coerce.number().int().min(1).max(100_000).default(1),
	pageSize: z.coerce.number().int().min(1).max(100).default(24)
});

export type AssetListQuery = z.infer<typeof assetListQuerySchema>;
