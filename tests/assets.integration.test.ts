import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ConflictError } from '../src/server/auth/errors';
import type { AuthSession } from '../src/server/auth/types';
import { AssetRepository } from '../src/server/assets/repository';
import { AssetService } from '../src/server/assets/service';
import type { ImageObjectStorage } from '../src/server/assets/storage';
import { createDatabaseConnection, type DatabaseConnection } from '../src/server/db/client';
import { authUsers } from '../src/server/db/schema';
import { loadLocalEnvironment, localDatabaseUrl } from '../src/server/db/scripts/config';
import { FriendRepository } from '../src/server/friends/repository';
import { FriendService } from '../src/server/friends/service';
import { PostRepository } from '../src/server/posts/repository';
import { PostService } from '../src/server/posts/service';

describe('database-backed image uploads', () => {
	let connection: DatabaseConnection;
	let actor: AuthSession;
	const suffix = crypto.randomUUID();
	const requestPrefix = `asset-test-${suffix}`;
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
		const [user] = await connection.db
			.insert(authUsers)
			.values({ displayName: `Asset test ${suffix}`, role: 't1' })
			.returning({ id: authUsers.id });
		if (!user) throw new Error('Failed to create the asset test actor.');
		actor = {
			userId: user.id,
			displayName: `Asset test ${suffix}`,
			role: 't1',
			authVersion: 1,
			sessionId: crypto.randomUUID(),
			authTokenId: crypto.randomUUID(),
			expiresAt: new Date('2035-01-01T00:00:00.000Z')
		};
	});

	afterAll(async () => {
		await connection.client`DELETE FROM audit_logs WHERE request_id LIKE ${`${requestPrefix}%`}`;
		await connection.client`DELETE FROM posts WHERE slug LIKE ${`asset-test-${suffix}%`}`;
		await connection.client`DELETE FROM friend_links WHERE title LIKE ${`Asset friend ${suffix}%`}`;
		await connection.client`DELETE FROM assets WHERE original_name LIKE ${`asset-test-${suffix}%`}`;
		await connection.client`DELETE FROM auth_users WHERE id = ${actor.userId}`;
		await connection.close();
	});

	it('stores an image once and reuses it by content hash', async () => {
		const service = new AssetService(new AssetRepository(connection.db), storage);
		const body = Uint8Array.from([
			0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
			...new TextEncoder().encode(suffix)
		]);
		const first = await service.uploadImage(
			{ body, originalName: `asset-test-${suffix}.png`, declaredMimeType: 'image/png' },
			actor,
			{ requestId: `${requestPrefix}-first` }
		);
		const second = await service.uploadImage(
			{ body, originalName: `asset-test-${suffix}-copy.png`, declaredMimeType: 'image/png' },
			actor,
			{ requestId: `${requestPrefix}-second` }
		);

		expect(first.reused).toBe(false);
		expect(second.reused).toBe(true);
		expect(second.id).toBe(first.id);
		expect(second.url).toBe(first.url);
		expect(storedObjects.size).toBe(1);
		expect(first.objectKey).toMatch(/^media\/image\/[a-f0-9]{2}\/[a-f0-9]{64}\.png$/u);
	});

	it('binds assets on save and only deletes them after every content reference is removed', async () => {
		const assetService = new AssetService(new AssetRepository(connection.db), storage);
		const postService = new PostService(new PostRepository(connection.db));
		const body = Uint8Array.from([
			0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
			...new TextEncoder().encode(`${suffix}-binding`)
		]);
		const asset = await assetService.uploadImage(
			{ body, originalName: `asset-test-${suffix}-binding.png`, declaredMimeType: 'image/png' },
			actor,
			{ requestId: `${requestPrefix}-binding-upload` }
		);
		const initiallyUnbound = await assetService.list({
			query: asset.contentHash,
			binding: 'unbound',
			kind: 'all',
			page: 1,
			pageSize: 20
		});
		expect(initiallyUnbound.items.map((item) => item.id)).toContain(asset.id);

		const post = await postService.create({
			title: 'Asset binding test',
			slug: `asset-test-${suffix}-binding`,
			excerpt: null,
			category: null,
			tags: [],
			contentMd: `## Resource\n\n![binding](${asset.url})`,
			status: 'draft'
		}, actor, { requestId: `${requestPrefix}-binding-create` });
		const bound = await assetService.list({
			query: asset.contentHash,
			binding: 'bound',
			kind: 'all',
			page: 1,
			pageSize: 20
		});
		expect(bound.items[0]?.references).toEqual([
			expect.objectContaining({ type: 'post', id: post.id, title: post.title })
		]);
		await expect(
			assetService.deleteAsset(asset.id, actor, { requestId: `${requestPrefix}-binding-blocked` })
		).rejects.toBeInstanceOf(ConflictError);

		await postService.update(post.id, {
			title: post.title,
			slug: post.slug,
			excerpt: post.excerpt,
			category: post.category,
			tags: post.tags,
			contentMd: '## Resource removed',
			status: 'draft',
			contentVersion: post.contentVersion
		}, actor, { requestId: `${requestPrefix}-binding-update` });
		const unbound = await assetService.list({
			query: asset.contentHash,
			binding: 'unbound',
			kind: 'all',
			page: 1,
			pageSize: 20
		});
		expect(unbound.items[0]?.references).toEqual([]);

		await assetService.deleteAsset(asset.id, actor, { requestId: `${requestPrefix}-binding-delete` });
		expect(storedObjects.has(asset.objectKey)).toBe(false);
		expect((await assetService.list({
			query: asset.contentHash,
			binding: 'all',
			kind: 'all',
			page: 1,
			pageSize: 20
		})).total).toBe(0);
	});

	it('tracks a local friend avatar as an asset reference until the friend switches to an external URL', async () => {
		const assetService = new AssetService(new AssetRepository(connection.db), storage);
		const friendService = new FriendService(new FriendRepository(connection.db), storage);
		const body = Uint8Array.from([
			0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
			...new TextEncoder().encode(`${suffix}-friend-avatar`)
		]);
		const asset = await assetService.uploadImage(
			{
				body,
				originalName: `asset-test-${suffix}-friend-avatar.png`,
				declaredMimeType: 'image/png'
			},
			actor,
			{ requestId: `${requestPrefix}-friend-upload` }
		);
		const friend = await friendService.create({
			title: `Asset friend ${suffix}`,
			url: 'https://friend.example.com',
			avatarUrl: null,
			avatarAssetId: asset.id,
			description: 'Local avatar reference test',
			tags: ['Test'],
			sortOrder: 10,
			enabled: true
		}, actor, { requestId: `${requestPrefix}-friend-create` });

		const bound = await assetService.list({
			query: asset.contentHash,
			binding: 'bound',
			kind: 'all',
			page: 1,
			pageSize: 20
		});
		expect(bound.items[0]?.references).toEqual([
			expect.objectContaining({ type: 'friend', id: friend.id, title: `友链：${friend.title}` })
		]);
		expect((await friendService.listPublic()).find((item) => item.id === friend.id)?.avatar).toBe(asset.url);
		await expect(
			assetService.deleteAsset(asset.id, actor, { requestId: `${requestPrefix}-friend-blocked` })
		).rejects.toBeInstanceOf(ConflictError);

		await friendService.update(friend.id, {
			title: friend.title,
			url: friend.url,
			avatarUrl: 'https://cdn.example.com/friend.png',
			avatarAssetId: null,
			description: friend.description,
			tags: friend.tags,
			sortOrder: friend.sortOrder,
			enabled: friend.enabled
		}, actor, { requestId: `${requestPrefix}-friend-update` });
		const unbound = await assetService.list({
			query: asset.contentHash,
			binding: 'unbound',
			kind: 'all',
			page: 1,
			pageSize: 20
		});
		expect(unbound.items[0]?.references).toEqual([]);

		await friendService.delete(friend.id, actor, { requestId: `${requestPrefix}-friend-delete` });
		await assetService.deleteAsset(asset.id, actor, { requestId: `${requestPrefix}-friend-asset-delete` });
		expect(storedObjects.has(asset.objectKey)).toBe(false);
	});
});
