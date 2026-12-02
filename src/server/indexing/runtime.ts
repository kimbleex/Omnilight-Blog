import { REMOTE_CONFIG } from '../../../config';
import { env } from 'cloudflare:workers';

import type { Database } from '../db/client';
import { AliEmbeddingProvider } from './embedding';
import { IndexingRepository } from './repository';
import { IndexingService } from './service';
import { EMBEDDING_DIMENSIONS } from './types';
import { CloudflareVectorizeAdapter } from './vectorize';

export interface IndexingRuntimeBindings {
	RAG_INDEX?: Vectorize;
	EMBEDDING_API_KEY?: string;
}

export function createRuntimeIndexingService(
	database: Database,
	bindings: IndexingRuntimeBindings = env as unknown as IndexingRuntimeBindings
): IndexingService {
	if (!REMOTE_CONFIG.agent_assistant.enabled) throw new Error('Agent assistant is disabled.');
	if (!bindings.RAG_INDEX) throw new Error('RAG_INDEX Vectorize binding is required.');
	const apiUrl = required(REMOTE_CONFIG.agent_assistant.embedding.apiUrl, 'EMBEDDING_API_URL');
	const apiKey = required(bindings.EMBEDDING_API_KEY, 'EMBEDDING_API_KEY');
	const model = required(REMOTE_CONFIG.agent_assistant.embedding.model, 'EMBEDDING_MODEL_NAME');
	const dimensions = Number(REMOTE_CONFIG.agent_assistant.embedding.dimensions);
	if (dimensions !== EMBEDDING_DIMENSIONS) {
		throw new Error(`EMBEDDING_DIMENSIONS must be ${EMBEDDING_DIMENSIONS}.`);
	}

	return new IndexingService(
		new IndexingRepository(database),
		new AliEmbeddingProvider({ apiUrl, apiKey, model, dimensions }),
		new CloudflareVectorizeAdapter(bindings.RAG_INDEX)
	);
}

function required(value: string | undefined, name: string): string {
	const normalized = value?.trim();
	if (!normalized) throw new Error(`${name} is required.`);
	return normalized;
}
