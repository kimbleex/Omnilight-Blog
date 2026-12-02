import type { Node, Parent } from 'unist';
import { unified } from 'unified';
import remarkDirective from 'remark-directive';
import remarkParse from 'remark-parse';

const markdownParser = unified().use(remarkParse).use(remarkDirective);
const textNodeTypes = new Set(['text', 'inlineCode', 'code']);
const excerptExcludedNodeTypes = new Set(['heading', 'code', 'html', 'image', 'leafDirective']);

interface SearchSnippetSources {
	excerpt: string | null;
	markdown: string;
}

export function createSearchSnippet(
	query: string,
	sources: SearchSnippetSources,
	maximumLength = 180
): string {
	const normalizedQuery = query.trim();
	const excerpt = normalizeText(sources.excerpt ?? '');
	const content = markdownToSearchText(sources.markdown);
	const matchingSource = [excerpt, content].find((value) => includesIgnoreCase(value, normalizedQuery));
	const source = matchingSource || excerpt || content;

	if (!source || source.length <= maximumLength) return source;

	const matchIndex = normalizedQuery
		? source.toLocaleLowerCase().indexOf(normalizedQuery.toLocaleLowerCase())
		: -1;
	const contextBefore = Math.floor((maximumLength - normalizedQuery.length) * 0.42);
	const initialStart = matchIndex >= 0 ? Math.max(0, matchIndex - contextBefore) : 0;
	const start = adjustStart(source, initialStart);
	const end = Math.min(source.length, start + maximumLength);
	const snippet = source.slice(start, end).trim();

	return `${start > 0 ? '…' : ''}${snippet}${end < source.length ? '…' : ''}`;
}

export function markdownToSearchText(markdown: string): string {
	const chunks: string[] = [];
	collectText(markdownParser.parse(markdown), chunks);
	return normalizeText(chunks.join(' '));
}

export function createMarkdownExcerpt(markdown: string, maximumLength = 180): string {
	const chunks: string[] = [];
	const readableMarkdown = markdown.replace(
		/^[\t ]*\{%\s*(?:video|audio)\b[^\r\n]*%\}[\t ]*$/gimu,
		''
	);
	collectExcerptText(markdownParser.parse(readableMarkdown), chunks);
	const content = normalizeText(chunks.join(' '));
	if (content.length <= maximumLength) return content;

	const end = adjustExcerptEnd(content, maximumLength);
	return `${content.slice(0, end).trim()}…`;
}

function collectText(node: Node, chunks: string[]): void {
	if (textNodeTypes.has(node.type) && 'value' in node && typeof node.value === 'string') {
		chunks.push(node.value);
		return;
	}

	if (node.type === 'image' && 'alt' in node && typeof node.alt === 'string') {
		chunks.push(node.alt);
	}

	if ('children' in node && Array.isArray((node as Parent).children)) {
		for (const child of (node as Parent).children) collectText(child, chunks);
	}
}

function collectExcerptText(node: Node, chunks: string[]): void {
	if (excerptExcludedNodeTypes.has(node.type)) return;

	if (textNodeTypes.has(node.type) && 'value' in node && typeof node.value === 'string') {
		chunks.push(node.value);
		return;
	}

	if ('children' in node && Array.isArray((node as Parent).children)) {
		for (const child of (node as Parent).children) collectExcerptText(child, chunks);
	}
}

function normalizeText(value: string): string {
	return value.replace(/\s+/gu, ' ').trim();
}

function includesIgnoreCase(value: string, query: string): boolean {
	return Boolean(query) && value.toLocaleLowerCase().includes(query.toLocaleLowerCase());
}

function adjustStart(value: string, start: number): number {
	if (start === 0 || !/[\p{Letter}\p{Number}]/u.test(value[start - 1] ?? '')) return start;
	const nextSpace = value.indexOf(' ', start);
	return nextSpace >= 0 && nextSpace - start <= 24 ? nextSpace + 1 : start;
}

function adjustExcerptEnd(value: string, maximumLength: number): number {
	if (!/[\p{Letter}\p{Number}]/u.test(value[maximumLength] ?? '')) return maximumLength;
	const previousSpace = value.lastIndexOf(' ', maximumLength);
	return previousSpace >= maximumLength - 24 ? previousSpace : maximumLength;
}
