import { REMOTE_CONFIG } from '../config';
import { writeFile } from 'node:fs/promises';
import { loadLocalEnvironment, localDatabaseUrl } from '../src/server/db/scripts/config';

import { createDatabaseConnection } from '../src/server/db/client';
import { chunkMarkdown } from '../src/server/indexing/chunker';
import { AliEmbeddingProvider } from '../src/server/indexing/embedding';
import { materializeChunks } from '../src/server/indexing/identity';
import { IndexingRepository } from '../src/server/indexing/repository';

loadLocalEnvironment();

const outputPath = process.argv[2];
if (!outputPath) throw new Error('Usage: tsx scripts/backfill-ali-vectors.ts OUTPUT.ndjson');

const model = REMOTE_CONFIG.agent_assistant.embedding.model;
const apiUrl = REMOTE_CONFIG.agent_assistant.embedding.apiUrl;
const apiKey = process.env.EMBEDDING_API_KEY;
const databaseUrl = localDatabaseUrl();
if (!model || !apiUrl || !apiKey || !databaseUrl) throw new Error('Embedding configuration and EMBEDDING_API_KEY are required.');

const embeddings = new AliEmbeddingProvider({ apiUrl, apiKey, model });
const connection = createDatabaseConnection(databaseUrl, { maxConnections: 2 });
try {
	const repository = new IndexingRepository(connection.db);
	const publications = await repository.listPublicationIndexRecords();
	const vectors: Array<{ id: string; values: number[]; metadata: Record<string, string | number | string[]> }> = [];
	for (const [position, record] of publications.entries()) {
		const source = await repository.getPublicationSource(record.postId);
		if (!source || source.postVersion !== record.publicVersion || record.indexedVersion !== record.publicVersion) {
			throw new Error(`Publication changed or is not indexed: ${record.postId}`);
		}
		const chunks = await materializeChunks(source.postId, source.postVersion, chunkMarkdown(source));
		const existingIds = new Set(await repository.vectorIdsForPost(source.postId));
		if (chunks.length !== record.chunkCount || chunks.some((chunk) => !existingIds.has(chunk.vectorId))) {
			throw new Error(`Chunk IDs differ from the current index: ${source.postId}`);
		}
		const values = await embeddings.embedDocuments(chunks.map((chunk) => chunk.embeddingText));
		for (const [index, chunk] of chunks.entries()) {
			vectors.push({
				id: chunk.vectorId,
				values: values[index]!,
				metadata: {
					postId: source.postId,
					postVersion: source.postVersion,
					status: 'published',
					...(source.categoryId ? { categoryId: source.categoryId } : {}),
					...(source.publishedAt ? { publishedAt: Math.floor(source.publishedAt.getTime() / 1_000) } : {}),
					chunkIndex: chunk.chunkIndex,
					headingPath: chunk.headingPath
				}
			});
		}
		console.log(`${position + 1}/${publications.length} posts, ${vectors.length} vectors prepared`);
	}
	await writeFile(outputPath, vectors.map((vector) => JSON.stringify(vector)).join('\n') + '\n', { mode: 0o600 });
	console.log(`Prepared ${vectors.length} vectors at ${outputPath}`);
} finally {
	await connection.close();
}
