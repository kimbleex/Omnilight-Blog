import { z } from 'zod';

export const createTaxonomyRequestSchema = z.object({
	name: z.string().trim().min(1, '名称不能为空。').max(80, '名称不能超过 80 个字符。')
});

export type CreateTaxonomyRequest = z.infer<typeof createTaxonomyRequestSchema>;
