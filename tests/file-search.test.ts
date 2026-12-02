import { describe, expect, it } from 'vitest';
import { searchFileIndex, type FileSearchEntry } from '../src/lib/file-search';

const entries: FileSearchEntry[] = [
	{ id: 'body', slug: 'body', title: 'Article', category: 'Programming', publishedAt: '2026-01-02', tags: ['Python'], excerpt: '', text: `${'before '.repeat(40)}测试 Python [x] ${'after '.repeat(40)}` },
	{ id: 'title', slug: 'title', title: 'Python', category: null, publishedAt: '2025-01-01', tags: [], excerpt: 'A guide', text: 'Python guide' },
	{ id: 'prefix', slug: 'prefix', title: 'Python guide', category: null, publishedAt: '2026-01-01', tags: [], excerpt: '', text: 'A guide' }
];

describe('static file search', () => {
	it('ranks matching titles above newer body matches', () => {
		expect(searchFileIndex(entries, 'PYTHON').map((item) => item.id)).toEqual(['title', 'prefix', 'body']);
	});

	it('matches Chinese, tags and multiple literal keywords', () => {
		expect(searchFileIndex(entries, '测试 Python').map((item) => item.id)).toEqual(['body']);
		expect(searchFileIndex(entries, '[x]')).toHaveLength(1);
		expect(searchFileIndex(entries, 'Programming 测试')).toHaveLength(1);
		expect(searchFileIndex(entries, 'Python absent')).toEqual([]);
	});

	it('centers body snippets on matches and limits results', () => {
		const [result] = searchFileIndex(entries, '测试');
		expect(result.snippet).toContain('测试');
		expect(result.snippet.length).toBeLessThanOrEqual(182);
		expect(searchFileIndex(entries, 'Python', 1)).toHaveLength(1);
		expect(searchFileIndex(entries, '   ')).toEqual([]);
	});
});
