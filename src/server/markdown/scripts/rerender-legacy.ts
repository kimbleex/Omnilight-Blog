import { and, eq, isNull, like, or } from 'drizzle-orm';

import { createDatabaseConnection } from '../../db/client';
import { posts } from '../../db/schema';
import { loadLocalEnvironment, localDatabaseUrl } from '../../db/scripts/config';
import { renderMarkdown } from '../render';

async function main(): Promise<void> {
	loadLocalEnvironment();
	const connection = createDatabaseConnection(localDatabaseUrl(), { maxConnections: 2 });

	try {
		const candidates = await connection.db
			.select({ id: posts.id, status: posts.status, contentMd: posts.contentMd })
			.from(posts)
			.where(
				and(
					isNull(posts.deletedAt),
					or(
						like(posts.contentMd, '%:::%'),
						like(posts.contentMd, '%{% video%'),
						like(posts.contentMd, '%{% audio%'),
						like(posts.contentMd, '%<iframe%')
					)
				)
			);

		const rendered = await Promise.all(candidates.map(async (post) => ({
			id: post.id,
			...(await renderMarkdown(post.contentMd, { highlightCode: post.status === 'published' }))
		})));

		await connection.db.transaction(async (transaction) => {
			for (const post of rendered) {
				await transaction
					.update(posts)
					.set({ contentHtml: post.html, toc: post.toc })
					.where(eq(posts.id, post.id));
			}
		});

		console.log(`Re-rendered ${rendered.length} legacy Markdown posts.`);
	} finally {
		await connection.close();
	}
}

await main();
