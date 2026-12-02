import { env } from 'cloudflare:workers';
import { REMOTE_CONFIG } from '../../../config';
import { AwsClient } from 'aws4fetch';

import { ConfigurationError } from '../auth/errors';
import { mediaObjectUrl } from '../r2/objects';
import { mediaPutOptions } from '../r2/runtime';

export interface ImageObjectStorage {
	exists(objectKey: string): Promise<boolean>;
	put(
		objectKey: string,
		body: Uint8Array,
		metadata: { contentType: string; contentHash: string; originalName: string }
	): Promise<void>;
	delete(objectKey: string): Promise<void>;
	publicUrl(objectKey: string): string;
	close(): void;
}

interface MediaRuntimeBindings {
	MEDIA_BUCKET?: R2Bucket;
	R2_DOMAIN?: string;
}

export async function createRuntimeImageStorage(
	bindings: MediaRuntimeBindings = env as unknown as MediaRuntimeBindings
): Promise<ImageObjectStorage> {
	if (import.meta.env.DEV) return createLocalS3Storage();
	if (!bindings.MEDIA_BUCKET) throw new ConfigurationError('MEDIA_BUCKET R2 binding is required.');
	const publicBaseUrl = normalizePublicBaseUrl(REMOTE_CONFIG.r2.publicDomain);
	const bucket = bindings.MEDIA_BUCKET;

	return {
		exists: async (objectKey) => Boolean(await bucket.head(objectKey)),
		put: async (objectKey, body, metadata) => {
			await bucket.put(
				objectKey,
				body,
				mediaPutOptions(metadata.contentType, metadata.contentHash, metadata.originalName)
			);
		},
		delete: async (objectKey) => {
			await bucket.delete(objectKey);
		},
		publicUrl: (objectKey) => mediaObjectUrl(publicBaseUrl, objectKey),
		close: () => undefined
	};
}

async function createLocalS3Storage(): Promise<ImageObjectStorage> {
	const { loadR2S3Config } = await import('../r2/config');
	const config = loadR2S3Config();
	const client = new AwsClient({
		accessKeyId: config.accessKeyId,
		secretAccessKey: config.secretAccessKey,
		service: 's3',
		region: config.region
	});

	return {
		exists: async (objectKey) => {
			const response = await client.fetch(s3ObjectUrl(config.endpoint, config.bucketName, objectKey), {
				method: 'HEAD'
			});
			if (response.status === 404) return false;
			assertStorageResponse(response, 'check');
			return true;
		},
		put: async (objectKey, body, metadata) => {
			const response = await client.fetch(s3ObjectUrl(config.endpoint, config.bucketName, objectKey), {
				method: 'PUT',
				body: body as Uint8Array<ArrayBuffer>,
				headers: {
					'content-type': metadata.contentType,
					'cache-control': 'public, max-age=31536000, immutable',
					'x-amz-meta-contenthash': metadata.contentHash,
					'x-amz-meta-originalname': encodeURIComponent(metadata.originalName)
				}
			});
			assertStorageResponse(response, 'upload');
		},
		delete: async (objectKey) => {
			const response = await client.fetch(s3ObjectUrl(config.endpoint, config.bucketName, objectKey), {
				method: 'DELETE'
			});
			assertStorageResponse(response, 'delete');
		},
		publicUrl: (objectKey) => mediaObjectUrl(config.publicBaseUrl, objectKey),
		close: () => undefined
	};
}

function s3ObjectUrl(endpoint: string, bucketName: string, objectKey: string): string {
	const encodedKey = objectKey.split('/').map(encodeURIComponent).join('/');
	return `${endpoint.replace(/\/+$/u, '')}/${encodeURIComponent(bucketName)}/${encodedKey}`;
}

function assertStorageResponse(response: Response, operation: 'check' | 'upload' | 'delete'): void {
	if (response.ok) return;
	throw new Error(`R2 ${operation} failed with HTTP ${response.status}.`);
}

function normalizePublicBaseUrl(value: string | undefined): string {
	if (!value) throw new ConfigurationError('R2_DOMAIN is required for public media URLs.');
	try {
		const url = new URL(value);
		if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error();
		return url.toString().replace(/\/+$/u, '');
	} catch {
		throw new ConfigurationError('R2_DOMAIN must be an absolute HTTP(S) URL.');
	}
}
