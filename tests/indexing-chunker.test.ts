import { describe, expect, it } from 'vitest';

import {
	CHUNK_HARD_MAX_TOKENS,
	chunkMarkdown,
	estimateTokens
} from '../src/server/indexing/chunker';
import { materializeChunks } from '../src/server/indexing/identity';

describe('Markdown indexing chunks', () => {
	it('keeps chunks inside H2-H4 sections and records source provenance', () => {
		const markdown = [
			'Introduction paragraph.',
			'',
			'## First section',
			'',
			'First paragraph.',
			'',
			'- one',
			'- two',
			'',
			'### Nested section',
			'',
			'Nested paragraph.',
			'',
			':::caution[Scope]',
			'Authorized systems only.',
			':::'
		].join('\n');
		const chunks = chunkMarkdown({
			title: 'Chunking test',
			slug: 'chunking-test',
			contentMd: markdown,
			toc: [{
				depth: 2,
				text: 'First section',
				anchor: 'first-section',
				children: [{ depth: 3, text: 'Nested section', anchor: 'nested-section' }]
			}]
		});

		expect(chunks.map((chunk) => chunk.headingPath)).toEqual([
			[],
			['First section'],
			['First section', 'Nested section']
		]);
		expect(chunks[1]?.anchor).toBe('first-section');
		expect(chunks[2]?.anchor).toBe('nested-section');
		expect(chunks[2]?.content).toContain('Authorized systems only.');
		for (const chunk of chunks) {
			expect(chunk.blockStart).toBeGreaterThan(0);
			expect(chunk.blockEnd).toBeGreaterThanOrEqual(chunk.blockStart);
			expect(chunk.sourceEndLine).toBeGreaterThanOrEqual(chunk.sourceStartLine);
		}
	});

	it('splits oversized atomic blocks without exceeding the hard limit', () => {
		const code = Array.from(
			{ length: 500 },
			(_, index) => `const value${index} = "${'x'.repeat(24)}";`
		).join('\n');
		const chunks = chunkMarkdown({
			title: 'Large code',
			slug: 'large-code',
			contentMd: `## Code\n\n\`\`\`ts\n${code}\n\`\`\``
		});

		expect(chunks.length).toBeGreaterThan(1);
		expect(chunks.every((chunk) => chunk.partCount === chunks.length)).toBe(true);
		expect(chunks.every((chunk) => estimateTokens(chunk.content) <= CHUNK_HARD_MAX_TOKENS)).toBe(true);
		expect(chunks.map((chunk) => chunk.partIndex)).toEqual(chunks.map((_, index) => index));
	});

	it('generates stable UUID vector ids for retries and changes ids for new versions', async () => {
		const chunks = chunkMarkdown({ title: 'Stable', slug: 'stable', contentMd: 'A paragraph.' });
		const first = await materializeChunks('11111111-1111-4111-8111-111111111111', 3, chunks);
		const retry = await materializeChunks('11111111-1111-4111-8111-111111111111', 3, chunks);
		const nextVersion = await materializeChunks('11111111-1111-4111-8111-111111111111', 4, chunks);

		expect(retry).toEqual(first);
		expect(first[0]?.vectorId).toMatch(/^[0-9a-f-]{36}$/u);
		expect(nextVersion[0]?.vectorId).not.toBe(first[0]?.vectorId);
	});
});
