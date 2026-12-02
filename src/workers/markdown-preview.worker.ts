/// <reference lib="webworker" />

import rehypeStringify from 'rehype-stringify';

import { createMarkdownProcessor } from '../lib/markdown/processor';
import type { TocEntry } from '../server/db/schema';

interface PreviewRequest {
	id: number;
	markdown: string;
}

interface PreviewResponse {
	id: number;
	html: string;
	toc: TocEntry[];
	error?: string;
}

self.addEventListener('message', async (event: MessageEvent<PreviewRequest>) => {
	const { id, markdown } = event.data;

	try {
		const result = await createMarkdownProcessor().use(rehypeStringify).process(markdown);
		self.postMessage({
			id,
			html: String(result),
			toc: (result.data.toc as TocEntry[] | undefined) ?? []
		} satisfies PreviewResponse);
	} catch (error) {
		self.postMessage({
			id,
			html: '',
			toc: [],
			error: error instanceof Error ? error.message : 'Preview failed.'
		} satisfies PreviewResponse);
	}
});
