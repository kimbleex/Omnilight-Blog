import { afterEach, describe, expect, it, vi } from 'vitest';

import { OpenAiCompatibleChatProvider } from '../src/server/assistant/chat';
import type { ChatToolDefinition } from '../src/server/assistant/types';

describe('OpenAI-compatible chat provider', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('requests chat completions with streaming enabled and yields text deltas', async () => {
		const encoder = new TextEncoder();
		const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
			const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
			expect(body).toMatchObject({
				model: 'chat-model',
				stream: true,
				messages: [
					{ role: 'user', content: 'Search the blog' },
					{
						role: 'assistant',
						content: null,
						reasoning_content: 'I should use the search result.',
						tool_calls: [{ id: 'call-1', function: { name: 'search_blog' } }]
					},
					{
						role: 'tool',
						name: 'search_blog',
						tool_call_id: 'call-1',
						content: '{"result_count":1}'
					}
				]
			});
			return new Response(new ReadableStream({
				start(controller) {
					controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n'));
					controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":" world"}}]}\n\ndata: [DONE]\n\n'));
					controller.close();
				}
			}), { headers: { 'content-type': 'text/event-stream' } });
		});
		vi.stubGlobal('fetch', fetchMock);
		const provider = new OpenAiCompatibleChatProvider({
			apiUrl: 'https://chat.example.com',
			apiKey: 'secret',
			model: 'chat-model'
		});

		const stream = await provider.stream([
			{ role: 'user', content: 'Search the blog' },
			{
				role: 'assistant',
				content: null,
				reasoningContent: 'I should use the search result.',
				toolCalls: [{
					id: 'call-1',
					type: 'function',
					function: { name: 'search_blog', arguments: '{"query":"RAG"}' }
				}]
			},
			{
				role: 'tool',
				name: 'search_blog',
				toolCallId: 'call-1',
				content: '{"result_count":1}'
			}
		]);
		const deltas: string[] = [];
		for await (const delta of stream) deltas.push(delta);

		expect(deltas).toEqual(['Hello', ' world']);
		expect(String(fetchMock.mock.calls[0]?.[0])).toBe('https://chat.example.com/v1/chat/completions');
		expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get('authorization')).toBe('Bearer secret');
	});

	it('registers tools on a non-streaming completion and parses the selected tool call', async () => {
		const tool: ChatToolDefinition = {
			type: 'function',
			function: {
				name: 'search_blog',
				description: 'Search the blog.',
				parameters: {
					type: 'object',
					properties: { query: { type: 'string' } },
					required: ['query']
				}
			}
		};
		const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
			const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
			expect(body).toMatchObject({
				model: 'chat-model',
				stream: false,
				tool_choice: 'auto',
				parallel_tool_calls: false,
				tools: [tool]
			});
			return Response.json({
				choices: [{
					message: {
						role: 'assistant',
						content: null,
						reasoning_content: 'Search the blog first.',
						tool_calls: [{
							id: 'call-1',
							type: 'function',
							function: {
								name: 'search_blog',
								arguments: '{"query":"Cloudflare posts"}'
							}
						}]
					},
					finish_reason: 'tool_calls'
				}]
			});
		});
		vi.stubGlobal('fetch', fetchMock);
		const provider = new OpenAiCompatibleChatProvider({
			apiUrl: 'https://chat.example.com',
			apiKey: 'secret',
			model: 'chat-model'
		});

		const result = await provider.complete(
			[{ role: 'user', content: 'What did the blog say about Cloudflare?' }],
			{ tools: [tool], toolChoice: 'auto' }
		);

		expect(result.finishReason).toBe('tool_calls');
		expect(result.message).toEqual({
			role: 'assistant',
			content: null,
			reasoningContent: 'Search the blog first.',
			toolCalls: [{
				id: 'call-1',
				type: 'function',
				function: {
					name: 'search_blog',
						arguments: '{"query":"Cloudflare posts"}'
				}
			}]
		});
	});

	it('parses a direct answer when the model does not select a tool', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => Response.json({
			choices: [{
				message: { role: 'assistant', content: 'Hello from the assistant.' },
				finish_reason: 'stop'
			}]
		})));
		const provider = new OpenAiCompatibleChatProvider({
			apiUrl: 'https://chat.example.com',
			apiKey: 'secret',
			model: 'chat-model'
		});

		await expect(provider.complete([{ role: 'user', content: 'Hello' }])).resolves.toEqual({
			message: { role: 'assistant', content: 'Hello from the assistant.' },
			finishReason: 'stop'
		});
	});

	it('surfaces a sanitized provider error', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => Response.json(
			{ error: { message: 'model unavailable' } },
			{ status: 503 }
		)));
		const provider = new OpenAiCompatibleChatProvider({
			apiUrl: 'https://chat.example.com/v1/chat/completions',
			apiKey: 'secret',
			model: 'chat-model'
		});

		await expect(provider.stream([{ role: 'user', content: 'Hello' }])).rejects.toThrow(
			'Chat model request failed (503): model unavailable'
		);
	});
});
