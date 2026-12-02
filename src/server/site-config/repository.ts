import { and, eq, isNull } from 'drizzle-orm';

import { NotFoundError, ValidationError } from '../auth/errors';
import type { Database } from '../db/client';
import { assets, auditLogs, siteConfigs } from '../db/schema';
import type { UpdateSiteConfigRequest } from './contracts';

const SITE_CONFIG_KEY = 'default';
type DatabaseTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface SiteConfigMutationActor {
	userId: string;
	requestId?: string;
}

const selection = {
	title: siteConfigs.title,
	avatar: siteConfigs.avatar,
	avatarAssetId: siteConfigs.avatarAssetId,
	avatarAlt: siteConfigs.avatarAlt,
	adminTitle: siteConfigs.adminTitle,
	adminName: siteConfigs.adminName,
	background: siteConfigs.background,
	backgroundAssetId: siteConfigs.backgroundAssetId,
	updatedAt: siteConfigs.updatedAt
};

export class SiteConfigRepository {
	constructor(private readonly database: Database) {}

	async get() {
		const [config] = await this.database
			.select(selection)
			.from(siteConfigs)
			.where(eq(siteConfigs.configKey, SITE_CONFIG_KEY))
			.limit(1);
		if (!config) throw new NotFoundError('站点配置尚未初始化。');
		return config;
	}

	async update(input: UpdateSiteConfigRequest, actor: SiteConfigMutationActor) {
		return this.database.transaction(async (transaction) => {
			const [current] = await transaction
				.select(selection)
				.from(siteConfigs)
				.where(eq(siteConfigs.configKey, SITE_CONFIG_KEY))
				.for('update')
				.limit(1);
			if (!current) throw new NotFoundError('站点配置尚未初始化。');
			await assertAvatarAsset(transaction, input.avatarAssetId);
			if (input.backgroundAssetId && input.background) {
				await assertBackgroundAsset(transaction, input.backgroundAssetId, input.background);
			}

			const [updated] = await transaction
				.update(siteConfigs)
				.set({ ...input, updatedAt: new Date() })
				.where(eq(siteConfigs.configKey, SITE_CONFIG_KEY))
				.returning(selection);
			if (!updated) throw new NotFoundError('站点配置尚未初始化。');
			await transaction.insert(auditLogs).values({
				actorUserId: actor.userId,
				action: 'site_config.updated',
				entityType: 'site_config',
				requestId: actor.requestId,
				metadata: {
					changedFields: Object.keys(input).filter(
						(key) => current[key as keyof UpdateSiteConfigRequest] !== input[key as keyof UpdateSiteConfigRequest]
					)
				}
			});
			return updated;
		});
	}
}

// The background URL is rendered into public pages, so it must be the
// public URL of the referenced asset, not an arbitrary address.
async function assertBackgroundAsset(
	transaction: DatabaseTransaction,
	assetId: string,
	url: string
): Promise<void> {
	const [asset] = await transaction
		.select({ mimeType: assets.mimeType, objectKey: assets.objectKey })
		.from(assets)
		.where(and(eq(assets.id, assetId), isNull(assets.deletedAt)))
		.limit(1);
	if (!asset) throw new NotFoundError('主页背景资源不存在或已删除。');
	if (!asset.mimeType.startsWith('image/')) {
		throw new ValidationError('主页背景必须使用图片资源。');
	}
	const encodedKey = asset.objectKey.split('/').map(encodeURIComponent).join('/');
	if (!url.endsWith(`/${encodedKey}`)) {
		throw new ValidationError('主页背景地址与资源不匹配。');
	}
}

async function assertAvatarAsset(
	transaction: DatabaseTransaction,
	assetId: string | null
): Promise<void> {
	if (!assetId) return;
	const [asset] = await transaction
		.select({ mimeType: assets.mimeType })
		.from(assets)
		.where(and(eq(assets.id, assetId), isNull(assets.deletedAt)))
		.limit(1);
	if (!asset) throw new NotFoundError('站点头像资源不存在或已删除。');
	if (!asset.mimeType.startsWith('image/')) {
		throw new ValidationError('站点头像必须使用图片资源。');
	}
}
