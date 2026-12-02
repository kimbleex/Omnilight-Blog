import { loadLocalEnvironment } from '../db/scripts/config';
import { REMOTE_CONFIG } from '../../../config';

export interface R2S3Config {
	bucketName: string;
	endpoint: string;
	publicBaseUrl: string;
	accessKeyId: string;
	secretAccessKey: string;
	region: 'auto';
}

export function loadR2S3Config(): R2S3Config {
	loadLocalEnvironment();

	const bucketName = REMOTE_CONFIG.r2.bucketName;
	const endpoint = normalizeEndpoint(REMOTE_CONFIG.r2.s3Api);
	const publicBaseUrl = normalizePublicBaseUrl(REMOTE_CONFIG.r2.publicDomain);
	const accessKeyId = required('R2_ACCESS_KEY_ID');
	const secretAccessKey = required('R2_SECRET_ACCESS_KEY');

	if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/u.test(bucketName)) {
		throw new Error('R2_BUCKET_NAME must be a valid R2 bucket name.');
	}

	return {
		bucketName,
		endpoint,
		publicBaseUrl,
		accessKeyId,
		secretAccessKey,
		region: 'auto'
	};
}

export function objectUrl(publicBaseUrl: string, objectKey: string): string {
	const encodedKey = objectKey.split('/').map(encodeURIComponent).join('/');
	return `${publicBaseUrl.replace(/\/+$/u, '')}/${encodedKey}`;
}

function required(name: 'R2_ACCESS_KEY_ID' | 'R2_SECRET_ACCESS_KEY'): string {
	const value = process.env[name]?.trim();
	if (!value) throw new Error(`${name} is required in .env.`);
	return value;
}

function normalizeEndpoint(value: string): string {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		throw new Error('R2_S3_API must be an absolute HTTPS URL.');
	}

	if (url.protocol !== 'https:') {
		throw new Error('R2_S3_API must use HTTPS.');
	}

	return url.origin;
}

function normalizePublicBaseUrl(value: string): string {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		throw new Error('R2_DOMAIN must be an absolute HTTP(S) URL.');
	}

	if (url.protocol !== 'https:' && url.protocol !== 'http:') {
		throw new Error('R2_DOMAIN must use HTTP or HTTPS.');
	}

	return url.toString().replace(/\/+$/u, '');
}
