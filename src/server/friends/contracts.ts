import { z } from 'zod';

const httpUrl = z
	.string()
	.trim()
	.max(2_048, '链接不能超过 2048 个字符。')
	.refine((value) => {
		try {
			const url = new URL(value);
			return url.protocol === 'https:' || url.protocol === 'http:';
		} catch {
			return false;
		}
	}, '请填写完整的 HTTP(S) 链接。');

const friendFields = {
	title: z.string().trim().min(1, '名称不能为空。').max(80, '名称不能超过 80 个字符。'),
	url: httpUrl,
	avatarUrl: httpUrl.nullable(),
	avatarAssetId: z.uuid('头像资源 ID 无效。').nullable(),
	description: z.string().trim().max(300, '简介不能超过 300 个字符。'),
	tags: z
		.array(z.string().trim().min(1).max(30, '单个标签不能超过 30 个字符。'))
		.max(8, '一条友链最多使用 8 个标签。')
		.transform((values) => [...new Set(values)]),
	sortOrder: z.number().int().min(-10_000).max(10_000),
	enabled: z.boolean()
};

function validateAvatarSource(
	value: { avatarUrl: string | null; avatarAssetId: string | null },
	context: z.RefinementCtx
): void {
	if (Boolean(value.avatarUrl) === Boolean(value.avatarAssetId)) {
		context.addIssue({
			code: 'custom',
			path: ['avatarUrl'],
			message: '请选择本地上传头像或填写图片链接，两者只能选择一种。'
		});
	}
}

export const createFriendRequestSchema = z.object(friendFields).superRefine(validateAvatarSource);
export const updateFriendRequestSchema = z.object(friendFields).superRefine(validateAvatarSource);

export type CreateFriendRequest = z.infer<typeof createFriendRequestSchema>;
export type UpdateFriendRequest = z.infer<typeof updateFriendRequestSchema>;
