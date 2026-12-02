export interface AssistantHistoryMessage {
	role: 'user' | 'assistant';
	content: string;
}

export interface AssistantChatInput {
	message: string;
	history: AssistantHistoryMessage[];
	locale: 'zh-CN' | 'en';
}

export interface ChatToolCall {
	id: string;
	type: 'function';
	function: {
		name: string;
		arguments: string;
	};
}

export interface ChatToolDefinition {
	type: 'function';
	function: {
		name: string;
		description: string;
		parameters: Record<string, unknown>;
	};
}

export type ChatCompletionMessage =
	| { role: 'system' | 'user'; content: string }
	| { role: 'assistant'; content: string | null; toolCalls?: ChatToolCall[]; reasoningContent?: string }
	| { role: 'tool'; content: string; toolCallId: string; name: string };

export interface ChatCompletionResult {
	message: Extract<ChatCompletionMessage, { role: 'assistant' }>;
	finishReason: string | null;
}

export interface ChatCompletionOptions {
	tools?: ChatToolDefinition[];
	toolChoice?: 'auto' | 'none';
	maxOutputTokens?: number;
}

export interface AssistantSource {
	id: number;
	title: string;
	heading: string | null;
	snippet: string;
	href: string;
}

export interface PreparedAssistantResponse {
	sources: AssistantSource[];
	deltas: Promise<AsyncIterable<string>> | null;
	immediate: string | null;
	retrievalUsed: boolean;
}

export interface ChatProvider {
	complete(
		messages: ChatCompletionMessage[],
		options?: ChatCompletionOptions,
		signal?: AbortSignal
	): Promise<ChatCompletionResult>;
	stream(
		messages: ChatCompletionMessage[],
		signal?: AbortSignal
	): Promise<AsyncIterable<string>>;
}
