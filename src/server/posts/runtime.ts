import { REMOTE_CONFIG } from '../../../config';
import { env } from 'cloudflare:workers';

import type { Database } from '../db/client';
import { createRuntimeIndexingService, type IndexingRuntimeBindings } from '../indexing/runtime';
import { PostRepository } from './repository';
import { PostService } from './service';

export function createRuntimePostService(
	database: Database,
	bindings: IndexingRuntimeBindings = env as unknown as IndexingRuntimeBindings
): PostService {
	const indexing = REMOTE_CONFIG.agent_assistant.enabled && hasIndexingConfiguration(bindings)
		? createRuntimeIndexingService(database, bindings)
		: undefined;
	return new PostService(new PostRepository(database), indexing);
}

function hasIndexingConfiguration(bindings: IndexingRuntimeBindings): boolean {
	return Boolean(
		bindings.RAG_INDEX &&
		(REMOTE_CONFIG.agent_assistant.embedding.apiUrl)?.trim() &&
		(bindings.EMBEDDING_API_KEY)?.trim() &&
		(REMOTE_CONFIG.agent_assistant.embedding.model)?.trim()
	);
}
