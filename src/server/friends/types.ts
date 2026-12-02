export interface FriendLink {
	id: string;
	title: string;
	url: string;
	avatar: string;
	avatarUrl: string | null;
	avatarAssetId: string | null;
	description: string;
	tags: string[];
	sortOrder: number;
	enabled: boolean;
	createdAt: string;
	updatedAt: string;
}

export type PublicFriendLink = Pick<
	FriendLink,
	'id' | 'title' | 'url' | 'avatar' | 'description' | 'tags'
>;
