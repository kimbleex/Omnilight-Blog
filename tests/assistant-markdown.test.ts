import { describe, expect, it } from 'vitest';

import { renderAssistantMarkdown } from '../src/lib/assistant-markdown';

describe('assistant markdown renderer', () => {
	it('renders common Markdown and fenced code blocks', () => {
		const html = renderAssistantMarkdown([
			'## Example',
			'',
			'Use `const` here.',
			'',
			'> Note',
			'',
			'- first',
			'- second',
			'',
			'```ts',
			'const answer = 42;',
			'```'
		].join('\n'));

		expect(html).toContain('<h2>Example</h2>');
		expect(html).toContain('<code>const</code>');
		expect(html).toContain('<blockquote>');
		expect(html).toContain('<ul>');
		expect(html).toContain('<pre data-language="ts"><code class="language-ts">');
		expect(html).toContain('const answer = 42;');
	});

	it('sanitizes unsafe HTML and link protocols', () => {
		const html = renderAssistantMarkdown([
			'<script>alert("unsafe")</script>',
			'',
			'[unsafe](javascript:alert(1))',
			'',
			'[safe](https://example.com)'
		].join('\n'));

		expect(html).not.toContain('<script');
		expect(html).not.toContain('javascript:');
		expect(html).toContain('<a>unsafe</a>');
		expect(html).toContain('target="_blank"');
		expect(html).toContain('rel="noopener noreferrer"');
	});
});
