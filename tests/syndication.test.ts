import { describe, expect, it } from 'vitest';

import { postPath, renderRssFeed, renderSitemap } from '../src/lib/syndication';

describe('RSS and sitemap XML', () => {
	it('renders an RSS feed with absolute, escaped public post data', () => {
		const xml = renderRssFeed({
			origin: 'https://blog.example.com',
			title: 'A & B',
			description: 'Notes <without markup>',
			language: 'zh-CN',
			generatedAt: new Date('2026-09-01T00:00:00.000Z'),
			posts: [{
				title: 'Cloudflare & Astro',
				slug: '中文 slug',
				excerpt: 'Use <Workers> safely.',
				category: 'Web',
				tags: ['Astro', 'Web'],
				publishedAt: '2026-08-31T12:00:00.000Z'
			}]
		});

		expect(xml).toContain('<title>A &amp; B</title>');
		expect(xml).toContain('<description>Notes &lt;without markup&gt;</description>');
		expect(xml).toContain('https://blog.example.com/posts/%E4%B8%AD%E6%96%87%20slug');
		expect(xml).toContain('<pubDate>Mon, 31 Aug 2026 12:00:00 GMT</pubDate>');
		expect(xml.match(/<category>Web<\/category>/gu)).toHaveLength(1);
		expect(xml).not.toContain('<Workers>');
	});

	it('renders a deduplicated sitemap with absolute URLs and last-modified dates', () => {
		const xml = renderSitemap('https://blog.example.com/ignored/path', [
			{ path: '/' },
			{ path: '/' },
			{ path: postPath('release-notes'), lastModified: '2026-08-31T12:00:00.000Z' }
		]);

		expect(xml.match(/<loc>https:\/\/blog\.example\.com\/<\/loc>/gu)).toHaveLength(1);
		expect(xml).toContain('<loc>https://blog.example.com/posts/release-notes</loc>');
		expect(xml).toContain('<lastmod>2026-08-31T12:00:00.000Z</lastmod>');
	});
});
