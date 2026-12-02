import type {
	ChatCompletionMessage,
	ChatCompletionOptions,
	ChatCompletionResult,
	ChatProvider,
	ChatToolCall
} from './types';

export interface OpenAiCompatibleChatConfig {
	apiUrl: string;
	apiKey: string;
	model: string;
	maxOutputTokens?: number;
}

interface ChatCompletionChunk {
	choices?: Array<{
		delta?: { content?: unknown };
	}>;
	error?: { message?: unknown };
}

interface ChatCompletionResponse {
	choices?: Array<{
			message?: {
				content?: unknown;
				reasoning_content?: unknown;
				tool_calls?: unknown;
		};
		finish_reason?: unknown;
	}>;
}

export class OpenAiCompatibleChatProvider implements ChatProvider {
	private readonly endpoint: string;
	private readonly model: string;

	constructor(private readonly config: OpenAiCompatibleChatConfig) {
		this.endpoint = chatCompletionEndpoint(config.apiUrl);
		this.model = required(config.model, 'CHAT_LLM_MODEL_NAME');
	}

	async complete(
		messages: ChatCompletionMessage[],
		options: ChatCompletionOptions = {},
		signal?: AbortSignal
	): Promise<ChatCompletionResult> {
		const response = await this.request({
			model: this.model,
			stream: false,
			max_tokens: options.maxOutputTokens ?? this.config.maxOutputTokens ?? 1_600,
			messages: messages.map(toProviderMessage),
			...(options.tools?.length ? {
				tools: options.tools,
				tool_choice: options.toolChoice ?? 'auto',
				parallel_tool_calls: false
			} : {})
		}, signal, 'application/json');
		const payload = await response.json() as ChatCompletionResponse;
		const choice = payload.choices?.[0];
		if (!choice?.message) throw new Error('Chat model returned no assistant message.');

		const toolCalls = parseToolCalls(choice.message.tool_calls);
		const content = parseAssistantContent(choice.message.content, toolCalls.length > 0);
		return {
			message: {
				role: 'assistant',
				content,
				...(typeof choice.message.reasoning_content === 'string'
					? { reasoningContent: choice.message.reasoning_content }
					: {}),
				...(toolCalls.length ? { toolCalls } : {})
			},
			finishReason: typeof choice.finish_reason === 'string' ? choice.finish_reason : null
		};
	}

	async stream(
		messages: ChatCompletionMessage[],
		signal?: AbortSignal
	): Promise<AsyncIterable<string>> {
		const response = await this.request({
			model: this.model,
			stream: true,
			max_tokens: this.config.maxOutputTokens ?? 1_600,
			messages: messages.map(toProviderMessage)
		}, signal, 'text/event-stream');
		if (!response.body) throw new Error('Chat model returned an empty stream.');
		return parseChatCompletionStream(response.body);
	}

	private async request(
		body: Record<string, unknown>,
		signal: AbortSignal | undefined,
		accept: string
	): Promise<Response> {
		const response = await fetch(this.endpoint, {
			method: 'POST',
			headers: {
				authorization: `Bearer ${required(this.config.apiKey, 'CHAT_LLM_API_KEY')}`,
				'content-type': 'application/json',
				accept
			},
			body: JSON.stringify(body),
			signal
		});

		if (!response.ok) {
			const detail = await providerErrorDetail(response);
			throw new Error(`Chat model request failed (${response.status}): ${detail}`);
		}
		return response;
	}
}

function toProviderMessage(message: ChatCompletionMessage): Record<string, unknown> {
	if (message.role === 'assistant') {
		return {
			role: message.role,
			content: message.content,
			...(message.reasoningContent !== undefined ? { reasoning_content: message.reasoningContent } : {}),
			...(message.toolCalls?.length ? { tool_calls: message.toolCalls } : {})
		};
	}
	if (message.role === 'tool') {
		return {
			role: message.role,
			content: message.content,
			tool_call_id: message.toolCallId,
			name: message.name
		};
	}
	return message;
}

function parseAssistantContent(value: unknown, hasToolCalls: boolean): string | null {
	if (typeof value === 'string') return value;
	if ((value === null || value === undefined) && hasToolCalls) return null;
	throw new Error('Chat model returned invalid assistant content.');
}

function parseToolCalls(value: unknown): ChatToolCall[] {
	if (value === undefined || value === null) return [];
	if (!Array.isArray(value)) throw new Error('Chat model returned invalid tool calls.');

	return value.map((entry) => {
		if (!isRecord(entry) || entry.type !== 'function' || !isRecord(entry.function)) {
			throw new Error('Chat model returned an invalid tool call.');
		}
		const id = entry.id;
		const name = entry.function.name;
		const argumentsValue = entry.function.arguments;
		if (typeof id !== 'string' || !id || typeof name !== 'string' || !name || typeof argumentsValue !== 'string') {
			throw new Error('Chat model returned incomplete tool call data.');
		}
		return {
			id,
			type: 'function',
			function: { name, arguments: argumentsValue }
		};
	});
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function* parseChatCompletionStream(
	body: ReadableStream<Uint8Array>
): AsyncGenerator<string> {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let buffer = '';

	try {
		while (true) {
			const { value, done } = await reader.read();
			buffer += decoder.decode(value, { stream: !done });
			const lines = buffer.split(/\r?\n/u);
			buffer = lines.pop() ?? '';

			for (const line of lines) {
				const payload = line.startsWith('data:') ? line.slice(5).trim() : '';
				if (!payload) continue;
				if (payload === '[DONE]') return;
				const chunk = JSON.parse(payload) as ChatCompletionChunk;
				if (chunk.error) {
					throw new Error(String(chunk.error.message ?? 'Chat model stream failed.'));
				}
				const content = chunk.choices?.[0]?.delta?.content;
				if (typeof content === 'string' && content) yield content;
			}

			if (done) break;
		}
	} finally {
		reader.releaseLock();
	}
}

function chatCompletionEndpoint(value: string): string {
	const url = new URL(required(value, 'CHAT_LLM_API_URL'));
	const path = url.pathname.replace(/\/+$/u, '');
	url.pathname = path.endsWith('/chat/completions')
		? path
		: `${path.endsWith('/v1') ? path : `${path}/v1`}/chat/completions`;
	url.search = '';
	url.hash = '';
	return url.toString();
}

async function providerErrorDetail(response: Response): Promise<string> {
	const body = (await response.text()).slice(0, 500);
	try {
		const parsed = JSON.parse(body) as {
			error?: { message?: unknown; code?: unknown };
			message?: unknown;
		};
		return String(parsed.error?.message ?? parsed.message ?? parsed.error?.code ?? 'unknown error');
	} catch {
		return body || 'unknown error';
	}
}

function required(value: string | undefined, name: string): string {
	const normalized = value?.trim();
	if (!normalized) throw new Error(`${name} is required.`);
	return normalized;
}
