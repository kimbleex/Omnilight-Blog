import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path';

import { unified } from 'unified';
import remarkParse from 'remark-parse';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import type { Node } from 'unist';

import { getReadingStats } from '../lib/reading';
import { createMarkdownExcerpt, markdownToSearchText } from '../lib/search';
import { slugify } from '../lib/slug';
import { renderMarkdown } from '../server/markdown/render';
import type { PostDetail, PublicPostSummary } from '../server/posts/types';
import type { PublicTaxonomy } from '../server/taxonomies/types';
import type { FileSearchEntry } from '../lib/file-search';

const POSTS_DIRECTORY = resolve('src/content/posts');

const metadataSchema = z.object({
	title: z.string().trim().min(1),
	slug: z.string().trim().optional(),
	abbrlink: z.union([z.string(), z.number()]).optional(),
	published: z.union([z.string(), z.date()]).optional(),
	updated: z.union([z.string(), z.date()]).optional(),
	created: z.union([z.string(), z.date()]).optional(),
	description: z.string().nullable().optional(),
	category: z.string().trim().nullable().optional(),
	tags: z.array(z.string().trim().min(1)).default([]),
	draft: z.boolean().default(false),
	deleted: z.union([z.string(), z.date(), z.boolean()]).nullable().optional(),
	image: z.string().optional()
});

export interface FileAsset {
	source: string;
	path: string;
	url: string;
}

export interface FilePost extends PostDetail, PublicPostSummary {
	categorySlug: string | null;
	tagSlugs: string[];
}

export interface FileContent {
	posts: FilePost[];
	assets: FileAsset[];
	categories: PublicTaxonomy[];
	tags: PublicTaxonomy[];
	search: FileSearchEntry[];
}

let cachedContent: Promise<FileContent> | undefined;
let cachedSignature = '';

export async function getCachedFileContent(): Promise<FileContent> {
	const directory = POSTS_DIRECTORY;
	const indexes = await findIndexes(directory);
	const timestamps = await Promise.all(indexes.map(async (path) => {
		const info = await stat(path);
		return `${path}:${info.mtimeMs}:${info.size}`;
	}));
	const signature = `${new Date().toISOString().slice(0, 16)}:${timestamps.join('|')}`;
	if (!cachedContent || signature !== cachedSignature) {
		cachedSignature = signature;
		cachedContent = loadFileContent(directory).catch((error: unknown) => {
			cachedContent = undefined;
			throw error;
		});
	}
	return cachedContent;
}

export async function loadFileContent(
	directory = POSTS_DIRECTORY,
	now = new Date()
): Promise<FileContent> {
	const posts: FilePost[] = [];
	const assets = new Map<string, FileAsset>();
	const slugs = new Set<string>();
	const root = await realpath(directory);

	for (const file of await findIndexes(root)) {
		const raw = await readFile(file, 'utf8');
		const frontmatter = raw.match(/^---\s*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/u);
		if (!frontmatter) throw new Error(`${file}: YAML frontmatter is required.`);
		const metadata = metadataSchema.parse(parseYaml(frontmatter[1]));
		if (metadata.draft || metadata.deleted) continue;
		const publishedAt = dateString(metadata.published, file, 'published');
		if (new Date(publishedAt) > now) continue;
		const slug = metadata.slug ?? String(metadata.abbrlink ?? basename(dirname(file)));
		if (!/^[\p{Letter}\p{Number}][\p{Letter}\p{Number}_-]*$/u.test(slug)) {
			throw new Error(`${file}: invalid slug "${slug}".`);
		}
		const slugKey = slug.toLocaleLowerCase('en-US');
		if (slugs.has(slugKey)) throw new Error(`${file}: duplicate slug "${slug}".`);
		slugs.add(slugKey);
		const postDirectory = dirname(file);
		const markdown = raw.slice(frontmatter[0].length).replace(/^\r?\n/u, '');
		const urls = collectResourceUrls(markdown);
		if (metadata.image) urls.add(metadata.image);
		let contentMd = markdown;
		for (const url of urls) {
			if (/^(?:[a-z][a-z\d+.-]*:|\/|#)/iu.test(url)) continue;
			const suffixIndex = url.search(/[?#]/u);
			const path = suffixIndex < 0 ? url : url.slice(0, suffixIndex);
			const suffix = suffixIndex < 0 ? '' : url.slice(suffixIndex);
			let decoded: string;
			try {
				decoded = decodeURIComponent(path);
			} catch {
				throw new Error(`${file}: invalid encoded resource path "${url}".`);
			}
			const source = await realpath(resolve(postDirectory, decoded));
			const localPath = relative(postDirectory, source);
			if (isAbsolute(localPath) || localPath === '..' || localPath.startsWith('../')) {
				throw new Error(`${file}: resources must stay inside their article directory: "${url}".`);
			}
			if (!((await stat(source)).isFile()) || /\.(?:md|mdx)$/iu.test(source)) {
				throw new Error(`${file}: resource is not a publishable file: "${url}".`);
			}
			const assetPath = `blog-assets/${slug}/${localPath.split('\\').join('/')}`;
			const assetUrl = `/${assetPath.split('/').map((part) =>
				encodeURIComponent(part).replace(/[!'()*]/gu, (character) =>
					`%${character.charCodeAt(0).toString(16).toUpperCase()}`
				)
			).join('/')}`;
			assets.set(assetPath, { source, path: assetPath, url: assetUrl });
			contentMd = contentMd.split(url).join(`${assetUrl}${suffix}`);
		}
		const rendered = await renderMarkdown(contentMd);
		posts.push({
			id: slug,
			slug,
			title: metadata.title,
			excerpt: metadata.description?.trim() || createMarkdownExcerpt(markdown) || null,
			category: metadata.category || null,
			categorySlug: metadata.category ? slugify(metadata.category) : null,
			tags: [...new Set(metadata.tags)],
			tagSlugs: [...new Set(metadata.tags.map(slugify))],
			status: 'published',
			publishedAt,
			createdAt: metadata.created ? dateString(metadata.created, file, 'created') : publishedAt,
			updatedAt: metadata.updated ? dateString(metadata.updated, file, 'updated') : publishedAt,
			contentVersion: 1,
			indexedVersion: null,
			indexingStatus: 'pending',
			contentMd,
			contentHtml: rendered.html,
			toc: rendered.toc,
			...getReadingStats(markdown)
		});
	}
	posts.sort((a, b) => b.publishedAt!.localeCompare(a.publishedAt!) || a.slug.localeCompare(b.slug));
	return {
		posts,
		assets: [...assets.values()],
		categories: collectTaxonomies(posts, 'category'),
		tags: collectTaxonomies(posts, 'tag'),
		search: posts.map((post) => ({
			id: post.id,
			slug: post.slug,
			title: post.title,
			category: post.category,
			publishedAt: post.publishedAt!,
			excerpt: post.excerpt ?? '',
			text: markdownToSearchText(post.contentMd),
			tags: post.tags
		}))
	};
}

async function findIndexes(directory: string): Promise<string[]> {
	const result: string[] = [];
	for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
		if (entry.name.startsWith('.') || entry.name.startsWith('_')) continue;
		const path = resolve(directory, entry.name);
		if (entry.isDirectory()) result.push(...await findIndexes(path));
		else if (entry.isFile() && entry.name === 'index.md') result.push(path);
	}
	return result;
}

function dateString(value: string | Date | undefined, file: string, field: string): string {
	const date = value ? new Date(value) : null;
	if (!date || Number.isNaN(date.getTime())) throw new Error(`${file}: a valid ${field} date is required.`);
	return date.toISOString();
}

function collectResourceUrls(markdown: string): Set<string> {
	const urls = new Set<string>();
	const tree = unified().use(remarkParse).parse(markdown);
	function walk(node: Node): void {
		if (['image', 'link', 'definition'].includes(node.type) && 'url' in node && typeof node.url === 'string') urls.add(node.url);
		if (node.type === 'html' && 'value' in node && typeof node.value === 'string') {
			for (const match of node.value.matchAll(/\b(?:src|poster)=\s*["']([^"']+)["']/giu)) urls.add(match[1]);
		}
		if (node.type === 'text' && 'value' in node && typeof node.value === 'string') {
			for (const match of node.value.matchAll(/\{%\s*(?:video|audio)\s+(?:"([^"]+)"|'([^']+)'|([^\s%]+))/giu)) {
				urls.add(match[1] ?? match[2] ?? match[3]);
			}
		}
		if ('children' in node && Array.isArray(node.children)) for (const child of node.children) walk(child as Node);
	}
	walk(tree);
	return urls;
}

function collectTaxonomies(posts: FilePost[], kind: 'category' | 'tag'): PublicTaxonomy[] {
	const result = new Map<string, PublicTaxonomy>();
	for (const post of posts) {
		const names = kind === 'category' ? (post.category ? [post.category] : []) : post.tags;
		for (const name of names) {
			const slug = slugify(name);
			if (!slug) throw new Error(`Invalid ${kind}: "${name}".`);
			const current = result.get(slug);
			if (current && current.name !== name) throw new Error(`Conflicting ${kind} slug "${slug}": "${current.name}" and "${name}".`);
			result.set(slug, { name, slug, postCount: (current?.postCount ?? 0) + 1 });
		}
	}
	return [...result.values()].sort((a, b) => a.name.localeCompare(b.name));
}
