import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ConflictError } from '../src/server/auth/errors';
import type { AuthSession } from '../src/server/auth/types';
import { AssetRepository } from '../src/server/assets/repository';
import { AssetService } from '../src/server/assets/service';
import type { ImageObjectStorage } from '../src/server/assets/storage';
import { createDatabaseConnection, type DatabaseConnection } from '../src/server/db/client';
import { authUsers } from '../src/server/db/schema';
import { loadLocalEnvironment, localDatabaseUrl } from '../src/server/db/scripts/config';
import { SiteConfigRepository } from '../src/server/site-config/repository';
import { SiteConfigService } from '../src/server/site-config/service';
import type { SiteIdentity } from '../src/server/site-config/types';

describe('database-backed site configuration', () => {
	let connection: DatabaseConnection;
	let service: SiteConfigService;
	let actor: AuthSession;
	let original: SiteIdentity;
	const suffix = crypto.randomUUID();
	const requestPrefix = `site-config-test-${suffix}`;
	const storedObjects = new Map<string, Uint8Array>();
	const storage: ImageObjectStorage = {
		exists: async (objectKey) => storedObjects.has(objectKey),
		put: async (objectKey, body) => {
			storedObjects.set(objectKey, body);
		},
		delete: async (objectKey) => {
			storedObjects.delete(objectKey);
		},
		publicUrl: (objectKey) => `https://r2.example.com/${objectKey}`,
		close: () => undefined
	};

	beforeAll(async () => {
		loadLocalEnvironment();
		connection = createDatabaseConnection(localDatabaseUrl(), { maxConnections: 1 });
		service = new SiteConfigService(new SiteConfigRepository(connection.db));
		original = await service.get();
		const [user] = await connection.db
			.insert(authUsers)
			.values({ displayName: `Site config test ${suffix}`, role: 't1' })
			.returning({ id: authUsers.id });
		if (!user) throw new Error('Failed to create the site config test actor.');
		actor = {
			userId: user.id,
			displayName: `Site config test ${suffix}`,
			role: 't1',
			authVersion: 1,
			sessionId: crypto.randomUUID(),
			authTokenId: crypto.randomUUID(),
			expiresAt: new Date('2035-01-01T00:00:00.000Z')
		};
	});

	afterAll(async () => {
		if (original && actor) {
			await service.update({
				title: original.title,
				avatar: original.avatar,
				avatarAssetId: original.avatarAssetId,
				avatarAlt: original.avatarAlt,
				adminTitle: original.adminTitle,
				adminName: original.adminName,
				background: original.background,
				backgroundAssetId: original.backgroundAssetId
			}, actor, { requestId: `${requestPrefix}-restore` });
		}
		await connection.client`DELETE FROM audit_logs WHERE request_id LIKE ${`${requestPrefix}%`}`;
		await connection.client`DELETE FROM assets WHERE original_name LIKE ${`site-config-test-${suffix}%`}`;
		await connection.client`DELETE FROM auth_users WHERE id = ${actor.userId}`;
		await connection.close();
	});

	it('updates and reads the singleton identity configuration', async () => {
		const updated = await service.update({
			title: `Site ${suffix}`,
			avatar: '/favicon.svg',
			avatarAssetId: null,
			avatarAlt: `Avatar ${suffix}`,
			adminTitle: `Admin ${suffix}`,
			adminName: `Owner ${suffix}`
		}, actor, { requestId: `${requestPrefix}-update` });

		expect(updated.title).toBe(`Site ${suffix}`);
		expect(await service.get()).toEqual(updated);
	});

	it('binds a local avatar asset until the site switches back to an address', async () => {
		const assetService = new AssetService(new AssetRepository(connection.db), storage);
		const body = Uint8Array.from([
			0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
			...new TextEncoder().encode(`${suffix}-site-avatar`)
		]);
		const asset = await assetService.uploadImage(
			{
				body,
				originalName: `site-config-test-${suffix}-avatar.png`,
				declaredMimeType: 'image/png'
			},
			actor,
			{ requestId: `${requestPrefix}-avatar-upload` }
		);

		await service.update({
			title: original.title,
			avatar: asset.url,
			avatarAssetId: asset.id,
			avatarAlt: original.avatarAlt,
			adminTitle: original.adminTitle,
			adminName: original.adminName
		}, actor, { requestId: `${requestPrefix}-avatar-bind` });

		const bound = await assetService.list({
			query: asset.contentHash,
			binding: 'bound',
			kind: 'all',
			page: 1,
			pageSize: 20
		});
		expect(bound.items[0]?.references).toEqual([
			expect.objectContaining({ type: 'site', id: 'default', title: '站点头像' })
		]);
		await expect(
			assetService.deleteAsset(asset.id, actor, { requestId: `${requestPrefix}-avatar-blocked` })
		).rejects.toBeInstanceOf(ConflictError);

		await service.update({
			title: original.title,
			avatar: original.avatar,
			avatarAssetId: original.avatarAssetId,
			avatarAlt: original.avatarAlt,
			adminTitle: original.adminTitle,
			adminName: original.adminName
		}, actor, { requestId: `${requestPrefix}-avatar-unbind` });
		const unbound = await assetService.list({
			query: asset.contentHash,
			binding: 'unbound',
			kind: 'all',
			page: 1,
			pageSize: 20
		});
		expect(unbound.items[0]?.references).toEqual([]);

		await assetService.deleteAsset(asset.id, actor, { requestId: `${requestPrefix}-avatar-delete` });
		expect(storedObjects.has(asset.objectKey)).toBe(false);
	});

	it('binds an uploaded home background until it is reset to the default wallpaper', async () => {
		const assetService = new AssetService(new AssetRepository(connection.db), storage);
		const body = Uint8Array.from([
			0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
			...new TextEncoder().encode(`${suffix}-site-background`)
		]);
		const asset = await assetService.uploadImage(
			{
				body,
				originalName: `site-config-test-${suffix}-background.png`,
				declaredMimeType: 'image/png'
			},
			actor,
			{ requestId: `${requestPrefix}-background-upload` }
		);
		const identity = {
			title: original.title,
			avatar: original.avatar,
			avatarAssetId: original.avatarAssetId,
			avatarAlt: original.avatarAlt,
			adminTitle: original.adminTitle,
			adminName: original.adminName
		};

		// The URL must be the asset's own public URL.
		await expect(service.update(
			{ ...identity, background: 'https://evil.example.com/x.png', backgroundAssetId: asset.id },
			actor,
			{ requestId: `${requestPrefix}-background-mismatch` }
		)).rejects.toThrow('主页背景地址与资源不匹配。');

		const bound = await service.update(
			{ ...identity, background: asset.url, backgroundAssetId: asset.id },
			actor,
			{ requestId: `${requestPrefix}-background-bind` }
		);
		expect(bound.background).toBe(asset.url);

		// Saving other fields without background keys leaves it in place.
		expect((await service.update(identity, actor, { requestId: `${requestPrefix}-background-keep` })).backgroundAssetId)
			.toBe(asset.id);

		const listed = await assetService.list({
			query: asset.contentHash,
			binding: 'bound',
			kind: 'all',
			page: 1,
			pageSize: 20
		});
		expect(listed.items[0]?.references).toEqual([
			expect.objectContaining({ type: 'site', id: 'default-background', title: '主页背景' })
		]);
		await expect(
			assetService.deleteAsset(asset.id, actor, { requestId: `${requestPrefix}-background-blocked` })
		).rejects.toBeInstanceOf(ConflictError);

		const reset = await service.update(
			{ ...identity, background: null, backgroundAssetId: null },
			actor,
			{ requestId: `${requestPrefix}-background-reset` }
		);
		expect(reset.background).toBeNull();
		await assetService.deleteAsset(asset.id, actor, { requestId: `${requestPrefix}-background-delete` });
		expect(storedObjects.has(asset.objectKey)).toBe(false);
	});
});
