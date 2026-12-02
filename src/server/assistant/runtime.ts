import { REMOTE_CONFIG } from '../../../config';
import { env } from 'cloudflare:workers';

import type { Database } from '../db/client';
import type { RateLimitBinding } from '../auth/types';
import { AliEmbeddingProvider } from '../indexing/embedding';
import { EMBEDDING_DIMENSIONS } from '../indexing/types';
import { CloudflareVectorizeAdapter } from '../indexing/vectorize';
import { OpenAiCompatibleChatProvider } from './chat';
import { AssistantRepository } from './repository';
import { AssistantService } from './service';

export interface AssistantRuntimeBindings {
	RAG_INDEX?: Vectorize;
	EMBEDDING_API_KEY?: string;
	CHAT_LLM_API_KEY?: string;
	CHAT_RATE_LIMITER?: RateLimitBinding;
}

export function getAssistantRuntimeBindings(): AssistantRuntimeBindings {
	return env as unknown as AssistantRuntimeBindings;
}

export function createRuntimeAssistantService(
	database: Database,
	bindings: AssistantRuntimeBindings = getAssistantRuntimeBindings()
): AssistantService {
	if (!REMOTE_CONFIG.agent_assistant.enabled) throw new Error('Agent assistant is disabled.');
	if (!bindings.RAG_INDEX) throw new Error('RAG_INDEX Vectorize binding is required.');
	const dimensions = Number(REMOTE_CONFIG.agent_assistant.embedding.dimensions);
	if (dimensions !== EMBEDDING_DIMENSIONS) {
		throw new Error(`EMBEDDING_DIMENSIONS must be ${EMBEDDING_DIMENSIONS}.`);
	}
	const embeddings = new AliEmbeddingProvider({
		apiUrl: required(REMOTE_CONFIG.agent_assistant.embedding.apiUrl, 'EMBEDDING_API_URL'),
		apiKey: required(bindings.EMBEDDING_API_KEY, 'EMBEDDING_API_KEY'),
		model: required(REMOTE_CONFIG.agent_assistant.embedding.model, 'EMBEDDING_MODEL_NAME'),
		dimensions
	});

	return new AssistantService(
		new AssistantRepository(database),
		embeddings,
		new CloudflareVectorizeAdapter(bindings.RAG_INDEX),
		new OpenAiCompatibleChatProvider({
			apiUrl: required(REMOTE_CONFIG.agent_assistant.chat.apiUrl, 'CHAT_LLM_API_URL'),
			apiKey: required(bindings.CHAT_LLM_API_KEY, 'CHAT_LLM_API_KEY'),
			model: required(REMOTE_CONFIG.agent_assistant.chat.model, 'CHAT_LLM_MODEL_NAME')
		})
	);
}

function required(value: string | undefined, name: string): string {
	const normalized = value?.trim();
	if (!normalized) throw new Error(`${name} is required.`);
	return normalized;
}
