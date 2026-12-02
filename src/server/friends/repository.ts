import { and, asc, eq, isNull } from 'drizzle-orm';

import { NotFoundError, ValidationError } from '../auth/errors';
import type { Database } from '../db/client';
import { assets, auditLogs, friendLinks } from '../db/schema';
import type { CreateFriendRequest, UpdateFriendRequest } from './contracts';

type DatabaseTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface FriendMutationActor {
	userId: string;
	requestId?: string;
}

const selection = {
	id: friendLinks.id,
	title: friendLinks.title,
	url: friendLinks.url,
	avatarUrl: friendLinks.avatarUrl,
	avatarAssetId: friendLinks.avatarAssetId,
	avatarObjectKey: assets.objectKey,
	description: friendLinks.description,
	tags: friendLinks.tags,
	sortOrder: friendLinks.sortOrder,
	enabled: friendLinks.enabled,
	createdAt: friendLinks.createdAt,
	updatedAt: friendLinks.updatedAt
};

export type FriendRow = Awaited<ReturnType<FriendRepository['listAdmin']>>[number];

export class FriendRepository {
	constructor(private readonly database: Database) {}

	listAdmin() {
		return this.database
			.select(selection)
			.from(friendLinks)
			.leftJoin(assets, eq(friendLinks.avatarAssetId, assets.id))
			.orderBy(asc(friendLinks.sortOrder), asc(friendLinks.createdAt), asc(friendLinks.id));
	}

	listPublic() {
		return this.database
			.select(selection)
			.from(friendLinks)
			.leftJoin(assets, eq(friendLinks.avatarAssetId, assets.id))
			.where(eq(friendLinks.enabled, true))
			.orderBy(asc(friendLinks.sortOrder), asc(friendLinks.createdAt), asc(friendLinks.id));
	}

	async create(
		input: CreateFriendRequest,
		actor: FriendMutationActor
	): Promise<FriendRow> {
		const friendId = await this.database.transaction(async (transaction) => {
			await assertAvatarAsset(transaction, input.avatarAssetId);
			const [created] = await transaction
				.insert(friendLinks)
				.values(input)
				.returning({ id: friendLinks.id });
			if (!created) throw new Error('Failed to create the friend link.');
			await writeAudit(transaction, actor, 'friend.created', created.id, {
				title: input.title,
				url: input.url,
				avatarSource: input.avatarAssetId ? 'asset' : 'external'
			});
			return created.id;
		});
		return this.getById(friendId);
	}

	async update(
		friendId: string,
		input: UpdateFriendRequest,
		actor: FriendMutationActor
	): Promise<FriendRow> {
		await this.database.transaction(async (transaction) => {
			const [current] = await transaction
				.select({ id: friendLinks.id, avatarAssetId: friendLinks.avatarAssetId })
				.from(friendLinks)
				.where(eq(friendLinks.id, friendId))
				.for('update')
				.limit(1);
			if (!current) throw new NotFoundError('友链不存在。');
			await assertAvatarAsset(transaction, input.avatarAssetId);
			await transaction
				.update(friendLinks)
				.set({ ...input, updatedAt: new Date() })
				.where(eq(friendLinks.id, friendId));
			await writeAudit(transaction, actor, 'friend.updated', friendId, {
				title: input.title,
				url: input.url,
				avatarSource: input.avatarAssetId ? 'asset' : 'external',
				avatarChanged: current.avatarAssetId !== input.avatarAssetId
			});
		});
		return this.getById(friendId);
	}

	async delete(friendId: string, actor: FriendMutationActor): Promise<void> {
		await this.database.transaction(async (transaction) => {
			const [deleted] = await transaction
				.delete(friendLinks)
				.where(eq(friendLinks.id, friendId))
				.returning({
					id: friendLinks.id,
					title: friendLinks.title,
					avatarAssetId: friendLinks.avatarAssetId
				});
			if (!deleted) throw new NotFoundError('友链不存在。');
			await writeAudit(transaction, actor, 'friend.deleted', friendId, {
				title: deleted.title,
				avatarAssetId: deleted.avatarAssetId
			});
		});
	}

	private async getById(friendId: string): Promise<FriendRow> {
		const [friend] = await this.database
			.select(selection)
			.from(friendLinks)
			.leftJoin(assets, eq(friendLinks.avatarAssetId, assets.id))
			.where(eq(friendLinks.id, friendId))
			.limit(1);
		if (!friend) throw new NotFoundError('友链不存在。');
		return friend;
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
	if (!asset) throw new NotFoundError('头像资源不存在或已删除。');
	if (!asset.mimeType.startsWith('image/')) {
		throw new ValidationError('友链头像必须使用图片资源。');
	}
}

async function writeAudit(
	transaction: DatabaseTransaction,
	actor: FriendMutationActor,
	action: string,
	friendId: string,
	metadata: Record<string, unknown>
): Promise<void> {
	await transaction.insert(auditLogs).values({
		actorUserId: actor.userId,
		action,
		entityType: 'friend_link',
		entityId: friendId,
		requestId: actor.requestId,
		metadata
	});
}
