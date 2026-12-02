import type { AuthSession, RequestMetadata } from '../auth/types';
import { createMediaObjectKey } from '../r2/objects';
import type { AssetListQuery } from './contracts';
import { prepareImageUpload } from './image';
import { AssetRepository } from './repository';
import type { ImageObjectStorage } from './storage';
import type { UploadedAsset } from './types';

export class AssetService {
	constructor(
		private readonly repository: AssetRepository,
		private readonly storage: ImageObjectStorage
	) {}

	async list(input: AssetListQuery) {
		const result = await this.repository.list(input);
		return {
			...result,
			items: result.items.map((asset) => ({
				...asset,
				createdAt: asset.createdAt.toISOString(),
				url: this.storage.publicUrl(asset.objectKey)
			}))
		};
	}

	async uploadImage(
		input: { body: Uint8Array; originalName: string; declaredMimeType: string },
		actor: AuthSession,
		metadata: RequestMetadata
	): Promise<UploadedAsset> {
		const image = await prepareImageUpload(input.body, input.originalName, input.declaredMimeType);
		const existing = await this.repository.findActiveByHash(image.contentHash);
		const objectKey = existing?.objectKey ?? createMediaObjectKey('image', image.contentHash, image.extension);

		if (!await this.storage.exists(objectKey)) {
			await this.storage.put(objectKey, image.body, {
				contentType: image.mimeType,
				contentHash: image.contentHash,
				originalName: image.originalName
			});
		}

		const registered = await this.repository.register({
			objectKey,
			originalName: image.originalName,
			mimeType: image.mimeType,
			byteSize: image.byteSize,
			contentHash: image.contentHash
		}, {
			userId: actor.userId,
			requestId: metadata.requestId
		});

		return {
			...registered.asset,
			url: this.storage.publicUrl(registered.asset.objectKey),
			reused: Boolean(existing) || registered.reused
		};
	}

	async deleteAsset(assetId: string, actor: AuthSession, metadata: RequestMetadata): Promise<void> {
		const mutationActor = { userId: actor.userId, requestId: metadata.requestId };
		const asset = await this.repository.markUnreferencedDeleted(assetId, mutationActor);
		try {
			await this.storage.delete(asset.objectKey);
		} catch (error) {
			await this.repository.restoreDeletion(
				asset,
				mutationActor,
				error instanceof Error ? error.message : 'Unknown storage error'
			);
			throw error;
		}
		await this.repository.finishDeletion(asset, mutationActor);
	}

	close(): void {
		this.storage.close();
	}
}
