export function createMediaObjectKey(
	kind: 'image' | 'video' | 'file',
	hash: string,
	extension: string
): string {
	return `media/${kind}/${hash.slice(0, 2)}/${hash}.${extension}`;
}

export function mediaObjectUrl(publicBaseUrl: string, objectKey: string): string {
	const encodedKey = objectKey.split('/').map(encodeURIComponent).join('/');
	return `${publicBaseUrl.replace(/\/+$/u, '')}/${encodedKey}`;
}
