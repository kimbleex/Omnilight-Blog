import type { Heading, RootContent } from 'mdast';
import type { Node, Parent } from 'unist';
import { unified } from 'unified';
import remarkDirective from 'remark-directive';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';

import type { TocEntry } from '../db/schema';
import type { ChunkingPost, MarkdownChunk } from './types';

export const CHUNK_TARGET_TOKENS = 550;
export const CHUNK_SOFT_MAX_TOKENS = 750;
export const CHUNK_HARD_MAX_TOKENS = 850;

interface Section {
	heading: string | null;
	anchor: string | null;
	path: string[];
	key: string;
}

interface Fragment {
	section: Section;
	blockStart: number;
	blockEnd: number;
	startLine: number;
	endLine: number;
	partIndex: number;
	partCount: number;
	content: string;
	tokens: number;
}

const markdownParser = unified().use(remarkParse).use(remarkGfm).use(remarkDirective);

export function chunkMarkdown(post: ChunkingPost): MarkdownChunk[] {
	const tree = markdownParser.parse(post.contentMd);
	const toc = flattenToc(post.toc ?? []);
	const headingLevels = new Map<number, { text: string; anchor: string | null }>();
	const generatedAnchors = new Map<string, number>();
	const fragments: Fragment[] = [];
	let tocCursor = 0;
	let blockIndex = 0;

	for (const node of tree.children) {
		if (isSectionHeading(node)) {
			const text = nodeText(node).trim();
			const anchorMatch = findTocAnchor(toc, tocCursor, node.depth, text);
			if (anchorMatch) tocCursor = anchorMatch.index + 1;
			const anchor = anchorMatch?.anchor ?? generatedAnchor(text, generatedAnchors);
			for (const depth of [...headingLevels.keys()]) {
				if (depth >= node.depth) headingLevels.delete(depth);
			}
			headingLevels.set(node.depth, { text, anchor });
			continue;
		}

		const content = nodeText(node).trim();
		if (!content) continue;
		blockIndex += 1;
		const section = currentSection(headingLevels);
		const startLine = node.position?.start.line ?? 1;
		const endLine = node.position?.end.line ?? startLine;
		const tokens = estimateTokens(content);

		if (tokens <= CHUNK_HARD_MAX_TOKENS) {
			fragments.push({
				section,
				blockStart: blockIndex,
				blockEnd: blockIndex,
				startLine,
				endLine,
				partIndex: 0,
				partCount: 1,
				content,
				tokens
			});
			continue;
		}

		fragments.push(...splitOversizedBlock(
			post.contentMd,
			node,
			section,
			blockIndex,
			startLine,
			endLine
		));
	}

	if (fragments.length === 0) {
		const content = post.title.trim() || post.slug;
		fragments.push({
			section: { heading: null, anchor: null, path: [], key: '' },
			blockStart: 1,
			blockEnd: 1,
			startLine: 1,
			endLine: 1,
			partIndex: 0,
			partCount: 1,
			content,
			tokens: estimateTokens(content)
		});
	}

	return mergeFragments(post, fragments);
}

export function estimateTokens(value: string): number {
	const cjk = value.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu)?.length ?? 0;
	const withoutCjk = value.replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu, ' ');
	const words = withoutCjk.match(/[\p{Letter}\p{Number}]+(?:['._:/+-][\p{Letter}\p{Number}]+)*/gu)?.length ?? 0;
	const punctuation = withoutCjk.match(/[^\s\p{Letter}\p{Number}]/gu)?.length ?? 0;
	return Math.max(1, Math.ceil(cjk + words * 1.3 + punctuation * 0.5));
}

function mergeFragments(post: ChunkingPost, fragments: Fragment[]): MarkdownChunk[] {
	const groups: Fragment[][] = [];
	let current: Fragment[] = [];
	let currentTokens = 0;

	const flush = () => {
		if (current.length > 0) groups.push(current);
		current = [];
		currentTokens = 0;
	};

	for (const fragment of fragments) {
		const previous = current.at(-1);
		const sectionChanged = previous && previous.section.key !== fragment.section.key;
		const splitPart = fragment.partCount > 1;
		const wouldExceedSoftMax = currentTokens + fragment.tokens > CHUNK_SOFT_MAX_TOKENS;
		const targetReached = currentTokens >= CHUNK_TARGET_TOKENS;

		if (sectionChanged || splitPart || targetReached || (current.length > 0 && wouldExceedSoftMax)) {
			flush();
		}

		current.push(fragment);
		currentTokens += fragment.tokens;
		if (splitPart) flush();
	}
	flush();

	return groups.map((group, chunkIndex) => {
		const first = group[0]!;
		const last = group.at(-1)!;
		const content = group.map((fragment) => fragment.content).join('\n\n').trim();
		const embeddingText = buildEmbeddingText(post.title, post.slug, first.section.path, content);
		const isSingleSplitPart = group.length === 1 && first.partCount > 1;
		return {
			chunkIndex,
			heading: first.section.heading,
			anchor: first.section.anchor,
			headingPath: first.section.path,
			blockStart: first.blockStart,
			blockEnd: last.blockEnd,
			sourceStartLine: first.startLine,
			sourceEndLine: last.endLine,
			partIndex: isSingleSplitPart ? first.partIndex : 0,
			partCount: isSingleSplitPart ? first.partCount : 1,
			content,
			embeddingText,
			tokenCount: estimateTokens(embeddingText)
		};
	});
}

function splitOversizedBlock(
	markdown: string,
	node: RootContent,
	section: Section,
	blockIndex: number,
	startLine: number,
	endLine: number
): Fragment[] {
	const source = node.position
		? markdown.slice(node.position.start.offset ?? 0, node.position.end.offset ?? markdown.length)
		: nodeText(node);
	const sourceLines = source.split(/\r?\n/u);
	const units: Array<{ content: string; startLine: number; endLine: number }> = [];

	for (let index = 0; index < sourceLines.length; index += 1) {
		const lineNumber = startLine + index;
		const content = readableSourceLine(sourceLines[index] ?? '');
		if (!content) continue;
		for (const part of splitTextToHardLimit(content)) {
			units.push({ content: part, startLine: lineNumber, endLine: lineNumber });
		}
	}

	if (units.length === 0) {
		for (const part of splitTextToHardLimit(nodeText(node))) {
			units.push({ content: part, startLine, endLine });
		}
	}

	const parts: Array<{ content: string; startLine: number; endLine: number; tokens: number }> = [];
	let current: typeof units = [];
	let currentTokens = 0;
	const flush = () => {
		if (current.length === 0) return;
		const content = current.map((unit) => unit.content).join('\n').trim();
		parts.push({
			content,
			startLine: current[0]!.startLine,
			endLine: current.at(-1)!.endLine,
			tokens: estimateTokens(content)
		});
		current = [];
		currentTokens = 0;
	};

	for (const unit of units) {
		const tokens = estimateTokens(unit.content);
		if (current.length > 0 && (currentTokens >= CHUNK_TARGET_TOKENS || currentTokens + tokens > CHUNK_SOFT_MAX_TOKENS)) {
			flush();
		}
		current.push(unit);
		currentTokens += tokens;
	}
	flush();

	return parts.map((part, partIndex) => ({
		section,
		blockStart: blockIndex,
		blockEnd: blockIndex,
		startLine: part.startLine,
		endLine: part.endLine,
		partIndex,
		partCount: parts.length,
		content: part.content,
		tokens: part.tokens
	}));
}

function splitTextToHardLimit(value: string): string[] {
	if (estimateTokens(value) <= CHUNK_HARD_MAX_TOKENS) return [value.trim()];
	const sentences = value.split(/(?<=[。！？!?；;.!])\s*/u).filter(Boolean);
	if (sentences.length > 1) return packUnits(sentences);

	const characters = [...value];
	const estimatedCharacters = Math.max(120, Math.floor(characters.length * CHUNK_SOFT_MAX_TOKENS / estimateTokens(value)));
	const parts: string[] = [];
	for (let index = 0; index < characters.length; index += estimatedCharacters) {
		parts.push(characters.slice(index, index + estimatedCharacters).join('').trim());
	}
	return parts.filter(Boolean);
}

function packUnits(units: string[]): string[] {
	const parts: string[] = [];
	let current = '';
	for (const unit of units) {
		const candidate = current ? `${current} ${unit}` : unit;
		if (current && estimateTokens(candidate) > CHUNK_SOFT_MAX_TOKENS) {
			parts.push(current.trim());
			current = unit;
		} else {
			current = candidate;
		}
	}
	if (current.trim()) parts.push(current.trim());
	return parts.flatMap((part) => estimateTokens(part) > CHUNK_HARD_MAX_TOKENS
		? splitTextToHardLimitWithoutSentences(part)
		: [part]);
}

function splitTextToHardLimitWithoutSentences(value: string): string[] {
	const characters = [...value];
	const size = Math.max(120, Math.floor(characters.length * CHUNK_SOFT_MAX_TOKENS / estimateTokens(value)));
	const parts: string[] = [];
	for (let index = 0; index < characters.length; index += size) {
		parts.push(characters.slice(index, index + size).join('').trim());
	}
	return parts.filter(Boolean);
}

function currentSection(headings: Map<number, { text: string; anchor: string | null }>): Section {
	const ordered = [...headings.entries()].sort(([left], [right]) => left - right);
	const current = ordered.at(-1)?.[1] ?? null;
	const path = ordered.map(([, heading]) => heading.text).filter(Boolean);
	return {
		heading: current?.text ?? null,
		anchor: current?.anchor ?? null,
		path,
		key: ordered.map(([depth, heading]) => `${depth}:${heading.text}`).join('\u0000')
	};
}

function buildEmbeddingText(title: string, slug: string, headingPath: string[], content: string): string {
	const lines = [`文章：${title}`, `Slug：${slug}`];
	if (headingPath.length > 0) lines.push(`章节：${headingPath.join(' > ')}`);
	lines.push('', content);
	return lines.join('\n');
}

function isSectionHeading(node: RootContent): node is Heading {
	return node.type === 'heading' && node.depth >= 2 && node.depth <= 4;
}

function nodeText(node: Node): string {
	if (node.type === 'code' && 'value' in node && typeof node.value === 'string') {
		const language = 'lang' in node && typeof node.lang === 'string' ? node.lang : '';
		return language ? `${language}\n${node.value}` : node.value;
	}
	if (node.type === 'image' && 'alt' in node && typeof node.alt === 'string') return node.alt;
	if ('value' in node && typeof node.value === 'string' && node.type !== 'html') return node.value;
	if ('children' in node && Array.isArray((node as Parent).children)) {
		return (node as Parent).children.map(nodeText).filter(Boolean).join(' ');
	}
	return '';
}

function readableSourceLine(value: string): string {
	return value
		.replace(/^\s{0,3}(?:#{1,6}\s+|[-+*]\s+|\d+[.)]\s+|>\s?)/u, '')
		.replace(/^\s*```[^\s]*\s*$/u, '')
		.replace(/[*_~`]+/gu, '')
		.trim();
}

function flattenToc(entries: TocEntry[]): TocEntry[] {
	return entries.flatMap((entry) => [entry, ...flattenToc(entry.children ?? [])]);
}

function findTocAnchor(
	toc: TocEntry[],
	start: number,
	depth: number,
	text: string
): { anchor: string; index: number } | null {
	for (let index = start; index < toc.length; index += 1) {
		const entry = toc[index]!;
		if (entry.depth === depth && entry.text === text) return { anchor: entry.anchor, index };
	}
	return null;
}

function generatedAnchor(text: string, counts: Map<string, number>): string | null {
	const base = text
		.normalize('NFKC')
		.toLocaleLowerCase('en-US')
		.replace(/[^\p{Letter}\p{Number}\s-]/gu, '')
		.trim()
		.replace(/\s+/gu, '-');
	if (!base) return null;
	const count = counts.get(base) ?? 0;
	counts.set(base, count + 1);
	return count === 0 ? base : `${base}-${count}`;
}
