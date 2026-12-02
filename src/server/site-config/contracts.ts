import { z } from 'zod';

const avatar = z
	.string()
	.trim()
	.min(1, '头像地址不能为空。')
	.max(2_048, '头像地址不能超过 2048 个字符。')
	.refine((value) => {
		if (value.startsWith('/') && !value.startsWith('//')) return true;
		try {
			const url = new URL(value);
			return url.protocol === 'https:' || url.protocol === 'http:';
		} catch {
			return false;
		}
	}, '头像地址必须是站内绝对路径或完整的 HTTP(S) 链接。');

export const updateSiteConfigRequestSchema = z.object({
	title: z.string().trim().min(1, '站点标题不能为空。').max(120),
	avatar,
	avatarAssetId: z.uuid('头像资源 ID 无效。').nullable(),
	avatarAlt: z.string().trim().min(1, '头像替代文本不能为空。').max(180),
	adminTitle: z.string().trim().min(1, '管理端标题不能为空。').max(120),
	adminName: z.string().trim().min(1, '管理员名称不能为空。').max(80),
	// Home background: an uploaded image asset and its public URL, or both
	// null for the generated wallpaper. Omit both to leave it unchanged.
	background: z.url({ protocol: /^https?$/u, error: '背景图片地址必须是 HTTP(S) 链接。' }).max(2_048).nullable().optional(),
	backgroundAssetId: z.uuid('背景资源 ID 无效。').nullable().optional()
}).refine(
	(value) => (value.background === undefined) === (value.backgroundAssetId === undefined) &&
		(value.background === null) === (value.backgroundAssetId === null),
	{ message: '背景图片地址和资源 ID 必须同时设置或同时清空。', path: ['backgroundAssetId'] }
);

export type UpdateSiteConfigRequest = z.infer<typeof updateSiteConfigRequestSchema>;
