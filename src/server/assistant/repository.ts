import { and, eq, inArray, isNotNull, isNull, lte } from 'drizzle-orm';

import type { Database } from '../db/client';
import { contentChunks, postPublications, posts } from '../db/schema';
import type { VectorSearchMatch } from '../indexing/types';

export interface RetrievedChunkRecord {
	vectorId: string;
	postId: string;
	postVersion: number;
	title: string;
	slug: string;
	heading: string | null;
	anchor: string | null;
	headingPath: string[];
	content: string;
	score: number;
}

export class AssistantRepository {
	constructor(private readonly database: Database) {}

	async findCurrentPublishedChunks(matches: VectorSearchMatch[]): Promise<RetrievedChunkRecord[]> {
		if (matches.length === 0) return [];
		const scores = new Map(matches.map((match) => [match.id, match.score]));
		const rows = await this.database
			.select({
				vectorId: contentChunks.vectorId,
				postId: contentChunks.postId,
				postVersion: contentChunks.postVersion,
				title: postPublications.title,
				slug: postPublications.slug,
				heading: contentChunks.heading,
				anchor: contentChunks.anchor,
				headingPath: contentChunks.headingPath,
				content: contentChunks.content
			})
			.from(contentChunks)
			.innerJoin(
				postPublications,
				and(
					eq(postPublications.postId, contentChunks.postId),
					eq(postPublications.postVersion, contentChunks.postVersion)
				)
			)
			.innerJoin(posts, eq(posts.id, postPublications.postId))
			.where(and(
				inArray(contentChunks.vectorId, matches.map((match) => match.id)),
				isNotNull(contentChunks.indexedAt),
				eq(posts.indexedVersion, postPublications.postVersion),
				eq(posts.indexingStatus, 'ready'),
				isNull(posts.deletedAt),
				lte(postPublications.publishedAt, new Date())
			));
		const byVectorId = new Map(rows.map((row) => [row.vectorId, row]));

		return matches.flatMap((match) => {
			const row = byVectorId.get(match.id);
			return row ? [{ ...row, score: scores.get(match.id) ?? 0 }] : [];
		});
	}
}
