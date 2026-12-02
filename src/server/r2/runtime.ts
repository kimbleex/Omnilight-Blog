import { env } from 'cloudflare:workers';

export { createMediaObjectKey, mediaObjectUrl } from './objects';

export interface R2RuntimeBindings {
	MEDIA_BUCKET?: R2Bucket;
}

export function getMediaBucket(bindings: R2RuntimeBindings = env as unknown as R2RuntimeBindings): R2Bucket {
	if (!bindings.MEDIA_BUCKET) {
		throw new Error('MEDIA_BUCKET R2 binding is required.');
	}

	return bindings.MEDIA_BUCKET;
}

export function mediaPutOptions(
	contentType: string,
	contentHash: string,
	originalName: string
): R2PutOptions {
	return {
		httpMetadata: {
			contentType,
			contentDisposition: 'inline',
			cacheControl: 'public, max-age=31536000, immutable'
		},
		customMetadata: {
			contentHash,
			originalName: encodeURIComponent(originalName)
		}
	};
}
