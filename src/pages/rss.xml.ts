import type { APIRoute } from 'astro';

import { siteConfig } from '../config/site';
import { renderRssFeed } from '../lib/syndication';
import { createRuntimePostService } from '@public-content';
import { createRuntimeSiteConfigService } from '@public-content';

export const prerender = false;

export const GET: APIRoute = async (context) => {
	const [posts, identity] = await Promise.all([
		createRuntimePostService(context.locals.database).listPublished(1, 50),
		createRuntimeSiteConfigService(context.locals.database).get()
	]);
	const defaultCopy = siteConfig.copy[siteConfig.defaultLocale];
	const body = renderRssFeed({
		origin: context.url.origin,
		title: identity.title,
		description: defaultCopy.metaDescription,
		language: siteConfig.defaultLocale,
		generatedAt: new Date(),
		posts: posts.items.flatMap((post) =>
			post.publishedAt
				? [{
					title: post.title,
					slug: post.slug,
					excerpt: post.excerpt,
					category: post.category,
					tags: post.tags,
					publishedAt: post.publishedAt
				}]
				: []
		)
	});

	return new Response(body, {
		headers: {
			'cache-control': 'public, max-age=0, must-revalidate',
			'content-type': 'application/rss+xml; charset=utf-8',
			'x-content-type-options': 'nosniff'
		}
	});
};
