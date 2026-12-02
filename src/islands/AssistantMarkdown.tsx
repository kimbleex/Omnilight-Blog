import { useMemo } from 'react';

import { renderAssistantMarkdown } from '../lib/assistant-markdown';

interface AssistantMarkdownProps {
	content: string;
}

export default function AssistantMarkdown({ content }: AssistantMarkdownProps) {
	const html = useMemo(() => renderAssistantMarkdown(content), [content]);

	return (
		<div
			className="markdown-body assistant-markdown"
			dangerouslySetInnerHTML={{ __html: html }}
		/>
	);
}
