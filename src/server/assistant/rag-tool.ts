import { z } from 'zod';

import { markdownToSearchText } from '../../lib/search';
import type { QueryEmbeddingProvider, VectorSearchAdapter } from '../indexing/types';
import { AssistantRepository, type RetrievedChunkRecord } from './repository';
import type { AssistantSource, ChatToolDefinition } from './types';

export const RAG_SEARCH_TOOL_NAME = 'search_blog';

const VECTOR_CANDIDATES = 30;

const ragSearchArgumentsSchema = z.object({
	query: z.string().trim().min(1).max(500)
}).strict();

export const ragSearchToolDefinition: ChatToolDefinition = {
	type: 'function',
	function: {
		name: RAG_SEARCH_TOOL_NAME,
		description: [
			'Semantically search the indexed public articles in this personal blog.',
			'Use it for questions about the blog, its author, published posts, or technical experience documented in the archive.',
			'The query must be a concise standalone search query that resolves references from the conversation.'
		].join(' '),
		parameters: {
			type: 'object',
			properties: {
				query: {
					type: 'string',
					description: 'A standalone semantic search query, including the relevant topic and constraints.'
				}
			},
			required: ['query'],
			additionalProperties: false
		}
	}
};

export interface RagToolExecution {
	sources: AssistantSource[];
	content: string;
	searched: boolean;
}

export class RagSearchTool {
	readonly definition = ragSearchToolDefinition;

	constructor(
		private readonly repository: AssistantRepository,
		private readonly embeddings: QueryEmbeddingProvider,
		private readonly vectors: VectorSearchAdapter
	) {}

	async execute(rawArguments: string, firstSourceId = 1): Promise<RagToolExecution> {
		const parsed = parseArguments(rawArguments);
		if (!parsed) {
			return {
				sources: [],
				searched: false,
				content: JSON.stringify({
					ok: false,
					error: 'Invalid search_blog arguments. Provide a query string.'
				})
			};
		}

		const queryVector = await this.embeddings.embedQuery(parsed.query);
		const matches = await this.vectors.query(queryVector, VECTOR_CANDIDATES);
		const chunks = await this.repository.findCurrentPublishedChunks(matches);
		const sources = chunks.map((chunk, index) => toSource(chunk, firstSourceId + index));

		return {
			sources,
			searched: true,
			content: JSON.stringify({
				ok: true,
				query: parsed.query,
				result_count: sources.length,
				references: chunks.map((chunk, index) => ({
					id: sources[index]!.id,
					title: sources[index]!.title,
					heading: sources[index]!.heading,
					href: sources[index]!.href,
					excerpt: chunk.content
				}))
			})
		};
	}
}

function parseArguments(value: string): z.infer<typeof ragSearchArgumentsSchema> | null {
	try {
		const result = ragSearchArgumentsSchema.safeParse(JSON.parse(value));
		return result.success ? result.data : null;
	} catch {
		return null;
	}
}

function toSource(chunk: RetrievedChunkRecord, id: number): AssistantSource {
	const readable = markdownToSearchText(chunk.content);
	return {
		id,
		title: chunk.title,
		heading: chunk.heading ?? chunk.headingPath.at(-1) ?? null,
		snippet: truncate(readable, 180),
		href: `/posts/${encodeURIComponent(chunk.slug)}${chunk.anchor ? `#${encodeURIComponent(chunk.anchor)}` : ''}`
	};
}

function truncate(value: string, maximum: number): string {
	if (value.length <= maximum) return value;
	return `${value.slice(0, maximum).trimEnd()}…`;
}
