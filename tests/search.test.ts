import { describe, expect, it } from 'vitest';

import { createMarkdownExcerpt, createSearchSnippet, markdownToSearchText } from '../src/lib/search';

describe('search snippets', () => {
	it('extracts readable text from Markdown without carrying HTML markup', () => {
		const text = markdownToSearchText('## Title\n\nUse **Cloudflare** with `curl_cffi`.\n\n<script>alert(1)</script>');

		expect(text).toContain('Title');
		expect(text).toContain('Cloudflare');
		expect(text).toContain('curl_cffi');
		expect(text).not.toContain('<script>');
	});

	it('centers the snippet around a matching term', () => {
		const snippet = createSearchSnippet(
			'cf_clearance',
			{
				excerpt: null,
				markdown: `${'before '.repeat(40)}the cf_clearance token must be refreshed${' after'.repeat(40)}`
			},
			100
		);

		expect(snippet).toContain('cf_clearance');
		expect(snippet.startsWith('…')).toBe(true);
		expect(snippet.endsWith('…')).toBe(true);
		expect(snippet.length).toBeLessThanOrEqual(102);
	});

	it('creates a concise homepage excerpt from readable body content', () => {
		const excerpt = createMarkdownExcerpt(
			'# Repeated title\n\n## Section heading\n\nReadable **body content** for the homepage.\n\n' +
			':::note[Notice]\nDirective body stays readable.\n:::\n\n' +
			'{% video "https://media.example/demo.mp4" %}\n\n' +
			'```ts\nconst secret = true;\n```\n\n' +
			'Long text '.repeat(30),
			120
		);

		expect(excerpt).toContain('Readable body content');
		expect(excerpt).toContain('Directive body stays readable');
		expect(excerpt).not.toContain('Repeated title');
		expect(excerpt).not.toContain('Section heading');
		expect(excerpt).not.toContain('secret');
		expect(excerpt).not.toContain('media.example');
		expect(excerpt.endsWith('…')).toBe(true);
		expect(excerpt.length).toBeLessThanOrEqual(121);
	});
});
