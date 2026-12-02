import type { Element, Root, RootContent, Text } from 'hast';
import rehypeAutolinkHeadings from 'rehype-autolink-headings';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import rehypeSlug from 'rehype-slug';
import remarkDirective from 'remark-directive';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { unified } from 'unified';

import type { TocEntry } from '../../server/db/schema';
import { remarkLegacyContent } from './extensions';

const admonitionClasses = [
	'admonition',
	'admonition-note',
	'admonition-tip',
	'admonition-important',
	'admonition-caution',
	'admonition-warning',
	'admonition-danger'
];

const sanitizeSchema: NonNullable<Parameters<typeof rehypeSanitize>[0]> = {
	...defaultSchema,
	attributes: {
		...defaultSchema.attributes,
		'*': [...(defaultSchema.attributes?.['*'] ?? []), 'ariaHidden'],
		a: (defaultSchema.attributes?.a ?? []).map((attribute) =>
			Array.isArray(attribute) && attribute[0] === 'className'
				? [...attribute, 'github-repo-link']
				: attribute
		),
		aside: [['className', ...admonitionClasses]],
		div: [...(defaultSchema.attributes?.div ?? []), ['className', 'admonition-title', 'markdown-directive']],
		video: [['className', 'markdown-media', 'markdown-video'], 'src', 'controls', 'preload', 'playsInline', 'poster'],
		audio: [['className', 'markdown-media', 'markdown-audio'], 'src', 'controls', 'preload'],
		input: [...(defaultSchema.attributes?.input ?? []), ['className', 'task-list-item-checkbox']],
		li: [...(defaultSchema.attributes?.li ?? []), ['className', 'task-list-item']],
		ul: [...(defaultSchema.attributes?.ul ?? []), ['className', 'contains-task-list']]
	},
	tagNames: [...(defaultSchema.tagNames ?? []), 'aside', 'video', 'audio'],
	protocols: {
		...defaultSchema.protocols,
		poster: ['http', 'https']
	}
};

interface MarkdownProcessorOptions {
	headingAnchors?: boolean;
}

export function createMarkdownProcessor(options: MarkdownProcessorOptions = {}) {
	const headingAnchors = options.headingAnchors ?? true;
	const processor = unified()
		.use(remarkParse)
		.use(remarkGfm)
		.use(remarkDirective)
		.use(remarkLegacyContent)
		.use(remarkRehype);

	if (headingAnchors) processor.use(rehypeSlug);
	processor.use(rehypeSanitize, sanitizeSchema);

	if (headingAnchors) {
		processor
			.use(captureTableOfContents)
			.use(rehypeAutolinkHeadings, {
				behavior: 'append',
				properties: { className: ['heading-anchor'], ariaLabel: 'Link to this section' },
				content: { type: 'text', value: '#' }
			});
	}

	return processor.use(protectExternalLinks);
}

function captureTableOfContents() {
	return (tree: Root, file: { data: Record<string, unknown> }) => {
		const entries: TocEntry[] = [];
		const stack: TocEntry[] = [];

		visitElements(tree, (node) => {
			if (!/^h[2-4]$/.test(node.tagName)) return;

			const depth = Number(node.tagName.slice(1)) as TocEntry['depth'];
			const text = textContent(node).trim();
			const anchor = typeof node.properties.id === 'string' ? node.properties.id : '';

			if (!text || !anchor) return;

			const entry: TocEntry = { depth, text, anchor };
			while (stack.length > 0 && stack.at(-1)!.depth >= depth) stack.pop();

			const parent = stack.at(-1);
			if (parent) {
				parent.children ??= [];
				parent.children.push(entry);
			} else {
				entries.push(entry);
			}

			stack.push(entry);
		});

		file.data.toc = entries;
	};
}

function protectExternalLinks() {
	return (tree: Root) => {
		visitElements(tree, (node) => {
			if (node.tagName !== 'a' || typeof node.properties.href !== 'string') return;
			if (!/^https?:\/\//i.test(node.properties.href)) return;
			node.properties.rel = ['noopener', 'noreferrer'];
		});
	};
}

function visitElements(node: Root | Element, visitor: (node: Element) => void): void {
	for (const child of node.children) {
		if (child.type !== 'element') continue;
		visitor(child);
		visitElements(child, visitor);
	}
}

function textContent(node: Element): string {
	return node.children.map(readText).join('');
}

function readText(node: RootContent): string {
	if (node.type === 'text') return (node as Text).value;
	if ('children' in node) return node.children.map(readText).join('');
	return '';
}
