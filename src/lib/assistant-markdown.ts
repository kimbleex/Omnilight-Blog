import type { Element, Root } from 'hast';
import rehypeStringify from 'rehype-stringify';

import { createMarkdownProcessor } from './markdown/processor';

const assistantMarkdownProcessor = createMarkdownProcessor({ headingAnchors: false })
	.use(enhanceAssistantMarkup)
	.use(rehypeStringify);

export function renderAssistantMarkdown(markdown: string): string {
	try {
		return String(assistantMarkdownProcessor.processSync(markdown));
	} catch {
		return `<p>${escapeHtml(markdown).replace(/\n/gu, '<br>')}</p>`;
	}
}

function enhanceAssistantMarkup() {
	return (tree: Root) => {
		visitElements(tree, (node) => {
			if (node.tagName === 'a' && typeof node.properties.href === 'string') {
				if (/^https?:\/\//iu.test(node.properties.href)) {
					node.properties.target = '_blank';
					node.properties.rel = ['noopener', 'noreferrer'];
				}
				return;
			}

			if (node.tagName !== 'pre') return;
			const code = node.children.find((child): child is Element =>
				child.type === 'element' && child.tagName === 'code'
			);
			if (!code) return;
			const classNames = Array.isArray(code.properties.className)
				? code.properties.className.map(String)
				: [];
			for (const className of classNames) {
				const language = /^language-([a-z\d_+#.-]{1,32})$/iu.exec(className)?.[1];
				if (!language) continue;
				node.properties.dataLanguage = language;
				break;
			}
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

function escapeHtml(value: string): string {
	return value
		.replace(/&/gu, '&amp;')
		.replace(/</gu, '&lt;')
		.replace(/>/gu, '&gt;')
		.replace(/"/gu, '&quot;')
		.replace(/'/gu, '&#39;');
}
