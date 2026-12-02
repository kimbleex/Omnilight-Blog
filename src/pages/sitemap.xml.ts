import type { APIRoute } from 'astro';

import { postPath, renderSitemap } from '../lib/syndication';
import { createRuntimePostService } from '@public-content';

export const prerender = false;

const PUBLIC_PATHS = ['/', '/archive', '/categories', '/tags', '/about', '/friends'];

export const GET: APIRoute = async (context) => {
	const posts = await createRuntimePostService(context.locals.database).listPublishedArchive();
	const body = renderSitemap(context.url.origin, [
		...PUBLIC_PATHS.map((path) => ({ path })),
		...posts.map((post) => ({
			path: postPath(post.slug),
			lastModified: post.updatedAt
		}))
	]);

	return new Response(body, {
		headers: {
			'cache-control': 'public, max-age=0, must-revalidate',
			'content-type': 'application/xml; charset=utf-8',
			'x-content-type-options': 'nosniff'
		}
	});
};
