import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';

import { DEPLOYMENT_MODE } from '../config';
import { loadFileContent } from '../src/file/content';

if (DEPLOYMENT_MODE === 'FILE') {
	const root = resolve('dist');
	const content = await loadFileContent();
	const expectedSlugs = content.posts.map((post) => post.slug).sort();
	const index = JSON.parse(await readFile(resolve(root, 'search-index.json'), 'utf8')) as { slug: string }[];
	assert.deepEqual(index.map((entry) => entry.slug).sort(), expectedSlugs, 'Search must contain only published articles.');
	const postDirectory = resolve(root, 'posts');
	const articleSlugs = existsSync(postDirectory) ? await readdir(postDirectory) : [];
	assert.deepEqual(articleSlugs.sort(), expectedSlugs, 'Article output must contain only published articles.');
	for (const privatePath of ['admin', 'api', 'assistant', '_worker.js', 'source-snapshot.json']) {
		assert.ok(!existsSync(resolve(root, privatePath)), `Private route or data was emitted: ${privatePath}`);
	}
	const output = await listFiles(root);
	const outputFiles = new Set(output);
	const actualAssets = output.filter((path) => path.startsWith('blog-assets/')).sort();
	assert.deepEqual(actualAssets, content.assets.map((asset) => asset.path).sort(), 'Only published article resources may be copied.');
	let checkedLinks = 0;
	let checkedPages = 0;
	for (const path of output.filter((path) => path.endsWith('.html'))) {
		const html = await readFile(resolve(root, path), 'utf8');
		assert.ok(!/<[^>]+\b(?:data-assistant-trigger|data-requires-auth|data-auth-dialog)\b/u.test(html), `Private UI appeared in ${path}`);
		for (const match of html.matchAll(/\b(?:href|src|poster)=["']([^"']+)["']/gu)) {
			const url = match[1];
			if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/iu.test(url)) continue;
			const pathname = decodeURIComponent(new URL(url, `https://static.invalid/${path}`).pathname);
			const target = pathname.replace(/^\/|\/$/gu, '');
			assert.ok(
				outputFiles.has(target) || outputFiles.has(target ? `${target}/index.html` : 'index.html'),
				`Broken local URL in ${path}: ${url}`
			);
			checkedLinks += 1;
		}
		checkedPages += 1;
	}
	console.log(`FILE build verified: ${content.posts.length} articles, ${actualAssets.length} resources, ${checkedPages} HTML files, ${checkedLinks} local links.`);
}

async function listFiles(root: string, directory = ''): Promise<string[]> {
	const files: string[] = [];
	for (const entry of await readdir(resolve(root, directory), { withFileTypes: true })) {
		const path = directory ? `${directory}/${entry.name}` : entry.name;
		if (entry.isDirectory()) files.push(...await listFiles(root, path));
		else files.push(path);
	}
	return files;
}
