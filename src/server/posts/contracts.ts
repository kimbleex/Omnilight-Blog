import { z } from 'zod';

export const MAX_POST_REQUEST_BYTES = 4 * 1024 * 1024;

const title = z.string().trim().min(1, '标题不能为空。').max(180, '标题不能超过 180 个字符。');
const slug = z.string().trim().max(180, 'Slug 不能超过 180 个字符。');
const excerpt = z.string().trim().max(500, '摘要不能超过 500 个字符。').nullable();
const taxonomyName = z.string().trim().min(1).max(80);
const contentMd = z.string().max(1_000_000, 'Markdown 内容不能超过 1 MB。');
const tags = z
	.array(taxonomyName)
	.max(12, '一篇文章最多使用 12 个标签。')
	.transform((values) => [...new Set(values)]);

const postFields = {
	title,
	slug,
	excerpt,
	category: taxonomyName.nullable(),
	tags,
	contentMd,
	status: z.enum(['draft', 'published'])
};

export const createPostRequestSchema = z.object(postFields);

export const updatePostRequestSchema = z.object({
	...postFields,
	contentVersion: z.number().int().positive()
});

export const deletePostRequestSchema = z.object({
	contentVersion: z.number().int().positive()
});

export const publishPostRequestSchema = z.object({
	contentVersion: z.number().int().positive()
});

export const previewMarkdownRequestSchema = z.object({ contentMd });

export const postListQuerySchema = z.object({
	query: z.string().trim().max(100).default(''),
	status: z.enum(['all', 'draft', 'published']).default('all'),
	page: z.coerce.number().int().min(1).max(100_000).default(1),
	pageSize: z.coerce.number().int().min(1).max(100).default(20)
});

export const publicSearchQuerySchema = z.object({
	query: z.string().trim().min(1).max(100)
});

export type CreatePostRequest = z.input<typeof createPostRequestSchema>;
export type UpdatePostRequest = z.input<typeof updatePostRequestSchema>;
export type PostListQuery = z.infer<typeof postListQuerySchema>;
export type PublicSearchQuery = z.infer<typeof publicSearchQuerySchema>;
