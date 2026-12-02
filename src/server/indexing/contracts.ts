import { z } from 'zod';

export const vectorIndexListQuerySchema = z.object({
	query: z.string().trim().max(100).default(''),
	status: z.enum([
		'all',
		'attention',
		'ready',
		'unindexed',
		'stale',
		'processing',
		'failed'
	]).default('all'),
	page: z.coerce.number().int().min(1).max(100_000).default(1),
	pageSize: z.coerce.number().int().min(1).max(100).default(20)
});

export type VectorIndexListQuery = z.infer<typeof vectorIndexListQuerySchema>;
