import type { MarkdownChunk, MaterializedChunk } from './types';

export async function materializeChunks(
	postId: string,
	postVersion: number,
	chunks: MarkdownChunk[]
): Promise<MaterializedChunk[]> {
	return Promise.all(chunks.map(async (chunk) => {
		const contentHash = await sha256Hex(chunk.embeddingText);
		const id = await deterministicUuid(`${postId}:${postVersion}:${chunk.chunkIndex}:${contentHash}`);
		return { ...chunk, id, vectorId: id, contentHash };
	}));
}

export async function sha256Hex(value: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
	return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function deterministicUuid(value: string): Promise<string> {
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
	digest[6] = (digest[6]! & 0x0f) | 0x50;
	digest[8] = (digest[8]! & 0x3f) | 0x80;
	const hex = [...digest.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
