import { createHighlighterCore } from '@shikijs/core';
import { createJavaScriptRegexEngine } from '@shikijs/engine-javascript';
import bash from '@shikijs/langs/bash';
import css from '@shikijs/langs/css';
import diff from '@shikijs/langs/diff';
import go from '@shikijs/langs/go';
import html from '@shikijs/langs/html';
import java from '@shikijs/langs/java';
import javascript from '@shikijs/langs/javascript';
import json from '@shikijs/langs/json';
import markdown from '@shikijs/langs/markdown';
import python from '@shikijs/langs/python';
import rust from '@shikijs/langs/rust';
import sql from '@shikijs/langs/sql';
import tsx from '@shikijs/langs/tsx';
import typescript from '@shikijs/langs/typescript';
import yaml from '@shikijs/langs/yaml';
import rehypeShikiFromHighlighter from '@shikijs/rehype/core';
import githubDark from '@shikijs/themes/github-dark';
import githubLight from '@shikijs/themes/github-light';
import rehypeStringify from 'rehype-stringify';

import { createMarkdownProcessor } from '../../lib/markdown/processor';
import type { TocEntry } from '../db/schema';

export interface RenderedMarkdown {
	html: string;
	toc: TocEntry[];
}

let highlighterPromise: ReturnType<typeof createHighlighterCore> | undefined;

export async function renderMarkdown(
	markdown: string,
	options: { highlightCode?: boolean } = {}
): Promise<RenderedMarkdown> {
	const processor = createMarkdownProcessor();

	if (options.highlightCode ?? true) {
		const highlighter = await getPostHighlighter();
		processor.use(() =>
			rehypeShikiFromHighlighter(highlighter, {
				themes: { light: 'github-light', dark: 'github-dark' },
				defaultColor: false,
				fallbackLanguage: 'text',
				addLanguageClass: true
			})
		);
	}

	const result = await processor.use(rehypeStringify).process(markdown);

	return {
		html: String(result),
		toc: (result.data.toc as TocEntry[] | undefined) ?? []
	};
}

function getPostHighlighter() {
	highlighterPromise ??= createHighlighterCore({
		themes: [githubLight, githubDark],
		langs: [
			bash,
			css,
			diff,
			go,
			html,
			java,
			javascript,
			json,
			markdown,
			python,
			rust,
			sql,
			tsx,
			typescript,
			yaml
		],
		engine: createJavaScriptRegexEngine()
	});
	return highlighterPromise;
}
