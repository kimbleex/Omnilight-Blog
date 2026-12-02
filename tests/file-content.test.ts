import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { stringify } from 'yaml';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { loadFileContent } from '../src/file/content';

let root: string;

beforeEach(async () => { root = await mkdtemp(resolve(tmpdir(), 'omnilight-content-')); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

async function article(
	folder: string,
	metadata: Record<string, unknown> = {},
	body = '## Heading\n\nPublic **content**.'
) {
	const directory = resolve(root, folder);
	await mkdir(directory, { recursive: true });
	await writeFile(resolve(directory, 'index.md'), `---\n${stringify({
		title: folder, published: '2025-01-01', category: 'Programming', tags: ['Python'], ...metadata
	})}---\n\n${body}`);
	return directory;
}

describe('file content publishing', () => {
	it('excludes drafts, deleted, scheduled and private folders from posts, search and assets', async () => {
		await article('public');
		await article('draft', { draft: true }, 'DRAFT_SECRET ![](./missing-private.png)');
		await article('deleted', { deleted: '2025-01-01' }, 'DELETED_SECRET');
		await article('future', { published: '2099-01-01' }, 'FUTURE_SECRET');
		const ignored = await article('_deleted/broken');
		await writeFile(resolve(ignored, 'index.md'), 'This is deliberately invalid frontmatter.');
		await article('.private');
		const content = await loadFileContent(root, new Date('2026-01-01'));
		expect(content.posts.map((post) => post.slug)).toEqual(['public']);
		expect(content.assets).toEqual([]);
		expect(content.search.map((entry) => entry.slug)).toEqual(['public']);
		expect(JSON.stringify(content)).not.toMatch(/(?:DRAFT|DELETED|FUTURE)_SECRET/u);
		expect(content.categories).toEqual([{ name: 'Programming', slug: 'programming', postCount: 1 }]);
	});

	it('renders Markdown with headings, code highlighting, metadata and reading statistics', async () => {
		await article('folder', { slug: 'canonical', title: 'Article title', published: '2025-03-04', tags: ['Python', 'Python'] },
			'## Hello\n\nReadable content.\n\n```python\nprint("hello")\n```');
		const { posts } = await loadFileContent(root);
		expect(posts[0]).toMatchObject({
			slug: 'canonical', title: 'Article title', publishedAt: '2025-03-04T00:00:00.000Z',
			excerpt: 'Readable content.', tags: ['Python'], readingMinutes: 1
		});
		expect(posts[0].contentHtml).toContain('shiki');
		expect(posts[0].toc[0]).toMatchObject({ text: 'Hello' });
	});

	it('resolves reference images, covers, encoded filenames and HTML videos without reading code examples', async () => {
		const directory = await article('media', { image: './images/中文%20%29.png' },
			'![picture][image]\n\n[image]: ./images/中文%20%29.png?download=1#view\n\n' +
			'<iframe src="./videos/demo.mp4"></iframe>\n\n' +
			'```md\n![example](./does-not-exist.png)\n```');
		await mkdir(resolve(directory, 'images'));
		await mkdir(resolve(directory, 'videos'));
		await writeFile(resolve(directory, 'images/中文 ).png'), 'image bytes');
		await writeFile(resolve(directory, 'videos/demo.mp4'), 'video bytes');
		const content = await loadFileContent(root);
		expect(content.assets).toHaveLength(2);
		expect(content.posts[0].contentHtml).toContain('/blog-assets/media/images/%E4%B8%AD%E6%96%87%20%29.png?download=1#view');
		expect(content.posts[0].contentHtml).toContain('<video');
		expect(content.posts[0].contentHtml).toContain('/blog-assets/media/videos/demo.mp4');
		expect(content.posts[0].contentMd).toContain('![example](./does-not-exist.png)');
	});

	it('fails on missing media instead of publishing broken image links', async () => {
		await article('missing', {}, '![missing](./images/missing.png)');
		await expect(loadFileContent(root)).rejects.toThrow(/ENOENT/u);
	});

	it('refuses path traversal and symlinks pointing outside the article', async () => {
		const directory = await article('unsafe', {}, '![private](./linked.png)');
		await writeFile(resolve(root, 'secret.png'), 'secret');
		await symlink(resolve(root, 'secret.png'), resolve(directory, 'linked.png'));
		await expect(loadFileContent(root)).rejects.toThrow(/inside their article directory/u);
	});

	it('rejects colliding URLs and ambiguous taxonomy slugs', async () => {
		await article('one', { slug: 'same' });
		await article('two', { slug: 'Same' });
		await expect(loadFileContent(root)).rejects.toThrow(/duplicate slug/u);
		await article('two', { slug: 'different', category: 'programming' });
		await expect(loadFileContent(root)).rejects.toThrow(/Conflicting category slug/u);
	});

	it('rejects malformed dates and keeps external images external', async () => {
		await article('external', { published: 'invalid' });
		await expect(loadFileContent(root)).rejects.toThrow(/valid published/u);
		await article('external', {}, '![external](https://example.com/image.png)');
		const content = await loadFileContent(root);
		expect(content.assets).toEqual([]);
		expect(content.posts[0].contentHtml).toContain('https://example.com/image.png');
	});
});
