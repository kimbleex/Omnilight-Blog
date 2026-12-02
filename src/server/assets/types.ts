export interface UploadedAsset {
	id: string;
	url: string;
	objectKey: string;
	originalName: string;
	mimeType: string;
	byteSize: number;
	contentHash: string;
	reused: boolean;
}

export interface AssetReference {
	type: 'post' | 'page' | 'friend' | 'site';
	id: string;
	title: string;
	href: string;
	status?: 'draft' | 'published';
}

export interface ManagedAsset {
	id: string;
	url: string;
	objectKey: string;
	originalName: string;
	mimeType: string;
	byteSize: number;
	contentHash: string;
	createdAt: string;
	references: AssetReference[];
}

export interface AssetListResult {
	items: ManagedAsset[];
	total: number;
	page: number;
	pageSize: number;
	totalPages: number;
	summary: {
		total: number;
		unbound: number;
		totalBytes: number;
	};
}
