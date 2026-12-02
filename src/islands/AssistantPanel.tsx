import {
	BookOpen,
	ChevronDown,
	ExternalLink,
	LoaderCircle,
	MessageCircleMore,
	Plus,
	Send,
	Sparkles,
	Square,
	X
} from 'lucide-react';
import {
	useEffect,
	useRef,
	useState,
	type ComponentType,
	type KeyboardEvent,
	type SyntheticEvent
} from 'react';

import type { SiteCopy, SiteLocale } from '../config/site';

interface AssistantPanelProps {
	open: boolean;
	copy: SiteCopy['chrome']['assistant'];
	locale: SiteLocale;
	onClose: () => void;
	onAuthorizationRequired: () => void;
}

interface AssistantSource {
	id: number;
	title: string;
	heading: string | null;
	snippet: string;
	href: string;
}

interface ConversationMessage {
	id: string;
	role: 'user' | 'assistant';
	content: string;
	sources?: AssistantSource[];
	error?: boolean;
}

interface AssistantMarkdownProps {
	content: string;
}

type AssistantMarkdownModule = typeof import('./AssistantMarkdown');

let assistantMarkdownModulePromise: Promise<AssistantMarkdownModule> | null = null;

type AssistantEvent =
	| { type: 'status'; stage: string; message: string }
	| { type: 'sources'; items: AssistantSource[] }
	| { type: 'delta'; text: string }
	| { type: 'done' }
	| { type: 'error'; message: string };

export default function AssistantPanel({
	open,
	copy,
	locale,
	onClose,
	onAuthorizationRequired
}: AssistantPanelProps) {
	const [messages, setMessages] = useState<ConversationMessage[]>([]);
	const [question, setQuestion] = useState('');
	const [busy, setBusy] = useState(false);
	const [status, setStatus] = useState('');
	const [MarkdownRenderer, setMarkdownRenderer] = useState<ComponentType<AssistantMarkdownProps> | null>(null);
	const inputRef = useRef<HTMLTextAreaElement>(null);
	const endRef = useRef<HTMLDivElement>(null);
	const abortRef = useRef<AbortController | null>(null);

	useEffect(() => {
		if (open) requestAnimationFrame(() => inputRef.current?.focus());
	}, [open]);

	useEffect(() => {
		if (!open) return;
		endRef.current?.scrollIntoView({ behavior: busy ? 'auto' : 'smooth', block: 'end' });
	}, [busy, messages, open, status]);

	useEffect(() => () => abortRef.current?.abort(), []);

	function resetConversation() {
		abortRef.current?.abort();
		abortRef.current = null;
		setBusy(false);
		setStatus('');
		setMessages([]);
		setQuestion('');
		requestAnimationFrame(() => inputRef.current?.focus());
	}

	function stopResponse() {
		abortRef.current?.abort();
		abortRef.current = null;
		setBusy(false);
		setStatus('');
		setMessages((current) => current.map((message, index) =>
			index === current.length - 1 && message.role === 'assistant' && !message.content
				? { ...message, content: copy.stopped }
				: message
		));
	}

	async function submitQuestion(rawQuestion: string) {
		const message = rawQuestion.trim();
		if (!message || busy) return;
		prepareMarkdownRenderer();

		const history = messages
			.filter((item) => item.content && !item.error)
			.slice(-8)
			.map(({ role, content }) => ({ role, content }));
		const userMessage: ConversationMessage = {
			id: crypto.randomUUID(),
			role: 'user',
			content: message
		};
		const assistantId = crypto.randomUUID();
		setMessages((current) => [
			...current,
			userMessage,
			{ id: assistantId, role: 'assistant', content: '', sources: [] }
		]);
		setQuestion('');
		resizeInput(inputRef.current);
		setBusy(true);
		setStatus(copy.retrieving);
		const controller = new AbortController();
		abortRef.current = controller;

		try {
			const response = await fetch('/api/assistant/chat', {
				method: 'POST',
				headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
				credentials: 'same-origin',
				body: JSON.stringify({ message, history, locale }),
				signal: controller.signal
			});
			if (!response.ok) {
				if (response.status === 401 || response.status === 403) onAuthorizationRequired();
				throw new AssistantRequestError(response.status, await responseDetail(response));
			}
			if (!response.body) throw new Error('Assistant response has no body.');

			for await (const event of readAssistantEvents(response.body)) {
				if (event.type === 'status') {
					setStatus(event.message);
				} else if (event.type === 'sources') {
					updateMessage(assistantId, (current) => ({ ...current, sources: event.items }));
				} else if (event.type === 'delta') {
					updateMessage(assistantId, (current) => ({
						...current,
						content: `${current.content}${event.text}`
					}));
				} else if (event.type === 'error') {
					throw new Error(event.message);
				} else if (event.type === 'done') {
					setStatus('');
				}
			}
		} catch (error) {
			if (error instanceof DOMException && error.name === 'AbortError') return;
			const detail = error instanceof AssistantRequestError
				? error.status === 401 || error.status === 403
					? copy.authenticationRequired
					: error.status === 429
						? copy.rateLimited
						: error.detail || copy.error
				: copy.error;
			updateMessage(assistantId, (current) => ({
				...current,
				content: current.content || detail,
				error: !current.content
			}));
			setStatus('');
		} finally {
			if (abortRef.current === controller) abortRef.current = null;
			setBusy(false);
		}
	}

	function updateMessage(
		messageId: string,
		updater: (message: ConversationMessage) => ConversationMessage
	) {
		setMessages((current) => current.map((message) =>
			message.id === messageId ? updater(message) : message
		));
	}

	function prepareMarkdownRenderer() {
		if (MarkdownRenderer) return;
		void loadAssistantMarkdown()
			.then((module) => setMarkdownRenderer(() => module.default))
			.catch(() => undefined);
	}

	function handleSubmit(event: SyntheticEvent<HTMLFormElement>) {
		event.preventDefault();
		void submitQuestion(question);
	}

	function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
		if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
		event.preventDefault();
		void submitQuestion(question);
	}

	return (
		<>
			{open && <button className="assistant-scrim" type="button" aria-label={copy.closeLabel} onClick={onClose} />}
			<aside id="site-assistant-panel" className="assistant-panel" hidden={!open} aria-label={copy.title}>
				<header className="assistant-header">
					<div className="assistant-mark" aria-hidden="true"><Sparkles /></div>
					<div>
						<strong>{copy.title}</strong>
						<span>{copy.description}</span>
					</div>
					<div className="assistant-header-actions">
						<button type="button" aria-label={copy.newChatLabel} title={copy.newChatLabel} onClick={resetConversation}>
							<Plus aria-hidden="true" />
						</button>
						<button type="button" aria-label={copy.closeLabel} title={copy.closeLabel} onClick={onClose}>
							<X aria-hidden="true" />
						</button>
					</div>
				</header>

				<div className="assistant-conversation" aria-live="polite">
					{messages.length === 0 ? (
						<div className="assistant-welcome">
							<div aria-hidden="true"><MessageCircleMore /></div>
							<p>{copy.welcome}</p>
							<div className="assistant-suggestions">
								{copy.suggestions.map((suggestion) => (
									<button key={suggestion} type="button" onClick={() => void submitQuestion(suggestion)}>
										<span>{suggestion}</span>
										<Send aria-hidden="true" />
									</button>
								))}
							</div>
						</div>
					) : (
						messages.map((message) => (
							<article key={message.id} className={`assistant-message is-${message.role}${message.error ? ' is-error' : ''}`}>
								{message.role === 'assistant' && <Sparkles aria-hidden="true" />}
								<div className="assistant-message-body">
									{message.content && (
										message.role === 'assistant' && MarkdownRenderer
											? <MarkdownRenderer content={message.content} />
											: <p>{message.content}</p>
									)}
									{message.sources && message.sources.length > 0 && (
										<details className="assistant-sources">
											<summary>
												<BookOpen aria-hidden="true" />
												<span>{copy.sources}</span>
												<small>{message.sources.length}</small>
												<ChevronDown aria-hidden="true" />
											</summary>
											<div>
												{message.sources.map((source) => (
													<a key={source.id} href={source.href}>
														<small>[{source.id}] {source.heading || source.title}</small>
														<span>{source.title}</span>
														<p>{source.snippet}</p>
														<ExternalLink aria-hidden="true" />
													</a>
												))}
											</div>
										</details>
									)}
								</div>
							</article>
						))
					)}
					{busy && status && (
						<div className="assistant-status" role="status">
							<LoaderCircle className="spin" aria-hidden="true" />
							<span>{status}</span>
						</div>
					)}
					<div ref={endRef} />
				</div>

				<form className="assistant-composer" onSubmit={handleSubmit}>
					<textarea
						ref={inputRef}
						value={question}
						onChange={(event) => {
							setQuestion(event.target.value);
							resizeInput(event.currentTarget);
						}}
						onKeyDown={handleKeyDown}
						placeholder={copy.placeholder}
						aria-label={copy.placeholder}
						rows={1}
						maxLength={2_000}
						disabled={busy}
					/>
					{busy ? (
						<button className="assistant-send is-stop" type="button" aria-label={copy.stopLabel} title={copy.stopLabel} onClick={stopResponse}>
							<Square aria-hidden="true" />
						</button>
					) : (
						<button className="assistant-send" type="submit" aria-label={copy.sendLabel} title={copy.sendLabel} disabled={!question.trim()}>
							<Send aria-hidden="true" />
						</button>
					)}
				</form>
			</aside>
		</>
	);
}

function loadAssistantMarkdown(): Promise<AssistantMarkdownModule> {
	if (!assistantMarkdownModulePromise) {
		assistantMarkdownModulePromise = import('./AssistantMarkdown').catch((error: unknown) => {
			assistantMarkdownModulePromise = null;
			throw error;
		});
	}
	return assistantMarkdownModulePromise;
}

class AssistantRequestError extends Error {
	constructor(readonly status: number, readonly detail: string) {
		super(detail);
	}
}

async function responseDetail(response: Response): Promise<string> {
	try {
		const payload = await response.json() as { detail?: unknown };
		return typeof payload.detail === 'string' ? payload.detail : '';
	} catch {
		return '';
	}
}

async function* readAssistantEvents(
	body: ReadableStream<Uint8Array>
): AsyncGenerator<AssistantEvent> {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let buffer = '';
	try {
		while (true) {
			const { value, done } = await reader.read();
			buffer += decoder.decode(value, { stream: !done }).replace(/\r\n/gu, '\n');
			const blocks = buffer.split('\n\n');
			buffer = blocks.pop() ?? '';
			for (const block of blocks) {
				const data = block
					.split('\n')
					.filter((line) => line.startsWith('data:'))
					.map((line) => line.slice(5).trimStart())
					.join('\n');
				if (data) yield JSON.parse(data) as AssistantEvent;
			}
			if (done) break;
		}
	} finally {
		reader.releaseLock();
	}
}

function resizeInput(input: HTMLTextAreaElement | null) {
	if (!input) return;
	input.style.height = 'auto';
	input.style.height = `${Math.min(input.scrollHeight, 112)}px`;
}
