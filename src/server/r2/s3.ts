import {
	DeleteObjectCommand,
	GetObjectCommand,
	HeadBucketCommand,
	HeadObjectCommand,
	PutObjectCommand,
	S3Client,
} from '@aws-sdk/client-s3';

import type { R2S3Config } from './config';

export interface S3ObjectMetadata {
	contentType: string;
	contentLength: number;
	etag?: string;
}

export function createR2S3Client(config: R2S3Config): S3Client {
	return new S3Client({
		region: config.region,
		endpoint: config.endpoint,
		forcePathStyle: true,
		credentials: {
			accessKeyId: config.accessKeyId,
			secretAccessKey: config.secretAccessKey
		}
	});
}

export async function assertBucketAccess(client: S3Client, bucketName: string): Promise<void> {
	await client.send(new HeadBucketCommand({ Bucket: bucketName }));
}

export async function putS3Object(
	client: S3Client,
	config: R2S3Config,
	objectKey: string,
	body: Uint8Array | string,
	options: { contentType: string; cacheControl?: string; metadata?: Record<string, string> }
): Promise<void> {
	await client.send(
		new PutObjectCommand({
			Bucket: config.bucketName,
			Key: objectKey,
			Body: body,
			ContentType: options.contentType,
			CacheControl: options.cacheControl,
			Metadata: options.metadata
		})
	);
}

export async function headS3Object(
	client: S3Client,
	config: R2S3Config,
	objectKey: string
): Promise<S3ObjectMetadata | null> {
	try {
		const result = await client.send(
			new HeadObjectCommand({ Bucket: config.bucketName, Key: objectKey })
		);
		return {
			contentType: result.ContentType ?? 'application/octet-stream',
			contentLength: result.ContentLength ?? 0,
			etag: result.ETag
		};
	} catch (error) {
		if (isNotFound(error)) return null;
		throw error;
	}
}

export async function getS3Object(
	client: S3Client,
	config: R2S3Config,
	objectKey: string
): Promise<{ body: Uint8Array; metadata: S3ObjectMetadata } | null> {
	try {
		const result = await client.send(
			new GetObjectCommand({ Bucket: config.bucketName, Key: objectKey })
		);
		if (!result.Body) return null;

		return {
			body: await result.Body.transformToByteArray(),
			metadata: {
				contentType: result.ContentType ?? 'application/octet-stream',
				contentLength: result.ContentLength ?? 0,
				etag: result.ETag
			}
		};
	} catch (error) {
		if (isNotFound(error)) return null;
		throw error;
	}
}

export async function deleteS3Object(
	client: S3Client,
	config: R2S3Config,
	objectKey: string
): Promise<void> {
	await client.send(new DeleteObjectCommand({ Bucket: config.bucketName, Key: objectKey }));
}

function isNotFound(error: unknown): boolean {
	if (!error || typeof error !== 'object') return false;
	const response = error as { $metadata?: { httpStatusCode?: number }; name?: string };
	return (
		response.$metadata?.httpStatusCode === 404 ||
		response.name === 'NotFound' ||
		response.name === 'NoSuchKey'
	);
}
