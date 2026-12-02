import type { AuthSession, RequestMetadata } from '../auth/types';
import type { ImageObjectStorage } from '../assets/storage';
import type { CreateFriendRequest, UpdateFriendRequest } from './contracts';
import { FriendRepository, type FriendRow } from './repository';
import type { FriendLink, PublicFriendLink } from './types';

export class FriendService {
	constructor(
		private readonly repository: FriendRepository,
		private readonly storage: ImageObjectStorage
	) {}

	async listAdmin(): Promise<FriendLink[]> {
		return Promise.all((await this.repository.listAdmin()).map((row) => this.toFriend(row)));
	}

	async listPublic(): Promise<PublicFriendLink[]> {
		return Promise.all((await this.repository.listPublic()).map(async (row) => {
			const friend = await this.toFriend(row);
			return {
				id: friend.id,
				title: friend.title,
				url: friend.url,
				avatar: friend.avatar,
				description: friend.description,
				tags: friend.tags
			};
		}));
	}

	async create(input: CreateFriendRequest, actor: AuthSession, metadata: RequestMetadata) {
		return this.toFriend(await this.repository.create(input, mutationActor(actor, metadata)));
	}

	async update(
		friendId: string,
		input: UpdateFriendRequest,
		actor: AuthSession,
		metadata: RequestMetadata
	) {
		return this.toFriend(
			await this.repository.update(friendId, input, mutationActor(actor, metadata))
		);
	}

	delete(friendId: string, actor: AuthSession, metadata: RequestMetadata) {
		return this.repository.delete(friendId, mutationActor(actor, metadata));
	}

	close(): void {
		this.storage.close();
	}

	private async toFriend(row: FriendRow): Promise<FriendLink> {
		const avatar = row.avatarUrl ?? (row.avatarObjectKey ? this.storage.publicUrl(row.avatarObjectKey) : '');
		return {
			id: row.id,
			title: row.title,
			url: row.url,
			avatar,
			avatarUrl: row.avatarUrl,
			avatarAssetId: row.avatarAssetId,
			description: row.description,
			tags: row.tags,
			sortOrder: row.sortOrder,
			enabled: row.enabled,
			createdAt: row.createdAt.toISOString(),
			updatedAt: row.updatedAt.toISOString()
		};
	}
}

function mutationActor(actor: AuthSession, metadata: RequestMetadata) {
	return { userId: actor.userId, requestId: metadata.requestId };
}
