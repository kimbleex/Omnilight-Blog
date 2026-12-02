import { randomUUID } from 'node:crypto';

import { loadR2S3Config, objectUrl } from '../config';
import {
	assertBucketAccess,
	createR2S3Client,
	deleteS3Object,
	getS3Object,
	headS3Object,
	putS3Object
} from '../s3';

const config = loadR2S3Config();
const client = createR2S3Client(config);
const objectKey = `_checks/r2-${randomUUID()}.txt`;
const body = new TextEncoder().encode(`Omnilight R2 check ${new Date().toISOString()}`);
let uploaded = false;

try {
	await assertBucketAccess(client, config.bucketName);
	console.log(`Bucket access: ok (${config.bucketName})`);

	await putS3Object(client, config, objectKey, body, {
		contentType: 'text/plain; charset=utf-8',
		cacheControl: 'no-store'
	});
	uploaded = true;
	console.log(`Upload: ok (${objectKey})`);

	const head = await headS3Object(client, config, objectKey);
	if (!head || head.contentLength !== body.byteLength) {
		throw new Error('R2 head check did not return the uploaded object.');
	}
	console.log(`Head: ok (${head.contentLength} bytes)`);

	const downloaded = await getS3Object(client, config, objectKey);
	if (!downloaded || !bytesEqual(downloaded.body, body)) {
		throw new Error('R2 download check returned different bytes.');
	}
	console.log('Download: ok (bytes match)');

	const publicResponse = await fetch(objectUrl(config.publicBaseUrl, objectKey), {
		method: 'HEAD',
		redirect: 'follow'
	});
	console.log(`Public URL: ${publicResponse.status} (${config.publicBaseUrl})`);

	await deleteS3Object(client, config, objectKey);
	uploaded = false;
	if (await headS3Object(client, config, objectKey)) {
		throw new Error('R2 delete check still found the object.');
	}
	console.log('Delete: ok');
} finally {
	if (uploaded) await deleteS3Object(client, config, objectKey);
	client.destroy();
}

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
	return left.length === right.length && left.every((value, index) => value === right[index]);
}
