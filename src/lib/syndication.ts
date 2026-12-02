export interface RssFeedPost {
	title: string;
	slug: string;
	excerpt: string | null;
	category: string | null;
	tags: string[];
	publishedAt: string;
}

export interface SitemapEntry {
	path: string;
	lastModified?: string | null;
}

interface RssFeedInput {
	origin: string;
	title: string;
	description: string;
	language: string;
	generatedAt: Date;
	posts: RssFeedPost[];
}

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8"?>';

export function renderRssFeed(input: RssFeedInput): string {
	const siteUrl = absoluteUrl(input.origin, '/');
	const feedUrl = absoluteUrl(input.origin, '/rss.xml');
	const items = input.posts.map((post) => {
		const postUrl = absoluteUrl(input.origin, postPath(post.slug));
		const categories = [...new Set([post.category, ...post.tags].filter(isPresent))];

		return [
			'    <item>',
			`      <title>${escapeXml(post.title)}</title>`,
			`      <link>${escapeXml(postUrl)}</link>`,
			`      <guid isPermaLink="true">${escapeXml(postUrl)}</guid>`,
			`      <pubDate>${rssDate(post.publishedAt)}</pubDate>`,
			`      <description>${escapeXml(post.excerpt ?? '')}</description>`,
			...categories.map((category) => `      <category>${escapeXml(category)}</category>`),
			'    </item>'
		].join('\n');
	});

	return [
		XML_HEADER,
		'<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
		'  <channel>',
		`    <title>${escapeXml(input.title)}</title>`,
		`    <link>${escapeXml(siteUrl)}</link>`,
		`    <description>${escapeXml(input.description)}</description>`,
		`    <language>${escapeXml(input.language)}</language>`,
		`    <lastBuildDate>${input.generatedAt.toUTCString()}</lastBuildDate>`,
		`    <atom:link href="${escapeXml(feedUrl)}" rel="self" type="application/rss+xml" />`,
		...items,
		'  </channel>',
		'</rss>',
		''
	].join('\n');
}

export function renderSitemap(origin: string, entries: SitemapEntry[]): string {
	const seen = new Set<string>();
	const urls = entries.flatMap((entry) => {
		const location = absoluteUrl(origin, entry.path);
		if (seen.has(location)) return [];
		seen.add(location);

		return [[
			'  <url>',
			`    <loc>${escapeXml(location)}</loc>`,
			...(entry.lastModified ? [`    <lastmod>${isoDate(entry.lastModified)}</lastmod>`] : []),
			'  </url>'
		].join('\n')];
	});

	return [
		XML_HEADER,
		'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
		...urls,
		'</urlset>',
		''
	].join('\n');
}

export function postPath(slug: string): string {
	return `/posts/${encodeURIComponent(slug)}`;
}

function absoluteUrl(origin: string, path: string): string {
	const base = new URL(origin);
	base.pathname = '/';
	base.search = '';
	base.hash = '';
	return new URL(path, base).href;
}

function escapeXml(value: string): string {
	return value.replace(/[&<>"']/gu, (character) => ({
		'&': '&amp;',
		'<': '&lt;',
		'>': '&gt;',
		'"': '&quot;',
		"'": '&apos;'
	})[character]!);
}

function rssDate(value: string): string {
	return validDate(value).toUTCString();
}

function isoDate(value: string): string {
	return validDate(value).toISOString();
}

function validDate(value: string): Date {
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) throw new TypeError(`Invalid feed date: ${value}`);
	return date;
}

function isPresent(value: string | null): value is string {
	return Boolean(value);
}
