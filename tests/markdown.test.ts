import { describe, expect, it } from 'vitest';

import { renderMarkdown } from '../src/server/markdown/render';

describe('Markdown rendering', () => {
	it('creates a nested table of contents and safe heading anchors', async () => {
		const rendered = await renderMarkdown(
			'## 第一章\n\n正文\n\n### Details\n\n#### Deep section',
			{ highlightCode: false }
		);

		expect(rendered.toc).toEqual([
			{
				depth: 2,
				text: '第一章',
				anchor: 'user-content-第一章',
				children: [
					{
						depth: 3,
						text: 'Details',
						anchor: 'user-content-details',
						children: [
							{
								depth: 4,
								text: 'Deep section',
								anchor: 'user-content-deep-section'
							}
						]
					}
				]
			}
		]);
		expect(rendered.html).toContain('href="#user-content-第一章"');
	});

	it('supports GFM while discarding raw HTML and unsafe links', async () => {
		const rendered = await renderMarkdown(
			'[unsafe](javascript:alert(1))\n\n- [x] complete\n\n<script>alert(1)</script>',
			{ highlightCode: false }
		);

		expect(rendered.html).toContain('task-list-item');
		expect(rendered.html).not.toContain('javascript:');
		expect(rendered.html).not.toContain('<script');
	});

	it('adds Shiki highlighting to published code blocks', async () => {
		const rendered = await renderMarkdown('```ts\nconst ready: boolean = true;\n```');

		expect(rendered.html).toContain('class="shiki');
		expect(rendered.html).toContain('language-ts');
	});

	it('renders titled and untitled legacy admonitions', async () => {
		const rendered = await renderMarkdown(
			':::caution[使用范围]\n仅用于 `测试环境`。\n:::\n\n:::tip\n请先备份。\n:::',
			{ highlightCode: false }
		);

		expect(rendered.html).toContain('class="admonition admonition-caution"');
		expect(rendered.html).toContain('<div class="admonition-title">使用范围</div>');
		expect(rendered.html).toContain('class="admonition admonition-tip"');
		expect(rendered.html).toContain('<div class="admonition-title">提示</div>');
		expect(rendered.html).toContain('<code>测试环境</code>');
	});

	it('renders safe GitHub repository directives as external links', async () => {
		const rendered = await renderMarkdown('::github{repo="example/demo"}', {
			highlightCode: false
		});

		expect(rendered.html).toContain('class="github-repo-link"');
		expect(rendered.html).toContain('href="https://github.com/example/demo"');
		expect(rendered.html).toContain('rel="noopener noreferrer"');
	});

	it('renders safe legacy video and audio tags without allowing arbitrary embeds', async () => {
		const rendered = await renderMarkdown(
			'{% video "https://media.example/demo.mp4" %}\n\n{% audio ./podcast.mp3 %}\n\n<iframe src="https://media.example/legacy.webm"></iframe>\n\n<iframe src="https://example.com/embed"></iframe>',
			{ highlightCode: false }
		);

		expect(rendered.html).toContain('<video class="markdown-media markdown-video" src="https://media.example/demo.mp4" controls');
		expect(rendered.html).toContain('<audio class="markdown-media markdown-audio" src="./podcast.mp3" controls');
		expect(rendered.html).toContain('src="https://media.example/legacy.webm"');
		expect(rendered.html).not.toContain('<iframe');
		expect(rendered.html).not.toContain('https://example.com/embed');
	});
});
