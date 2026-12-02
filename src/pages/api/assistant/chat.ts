import type { APIRoute } from 'astro';

import { AssistantRateLimitError, AuthError } from '../../../server/auth/errors';
import { handleApi, parseJsonBody, requireApiSession } from '../../../server/auth/http';
import { assistantChatRequestSchema } from '../../../server/assistant/contracts';
import {
	createRuntimeAssistantService,
	getAssistantRuntimeBindings
} from '../../../server/assistant/runtime';
import type { PreparedAssistantResponse } from '../../../server/assistant/types';

export const prerender = false;

export const POST: APIRoute = (context) =>
	handleApi(async () => {
		const actor = requireApiSession(context, 'ai:use');
		const body = await parseJsonBody(context.request, assistantChatRequestSchema, {
			maxBytes: 20_000
		});
		const bindings = getAssistantRuntimeBindings();
		if (bindings.CHAT_RATE_LIMITER) {
			const rateLimit = await bindings.CHAT_RATE_LIMITER.limit({ key: actor.userId });
			if (!rateLimit.success) throw new AssistantRateLimitError();
		}
		let prepared: PreparedAssistantResponse;
		try {
			prepared = await createRuntimeAssistantService(context.locals.database, bindings).prepare(
				body,
				context.request.signal
			);
		} catch (error) {
			console.error('Assistant preparation failed.', error);
			throw new AuthError(
				body.locale === 'en'
					? 'The assistant is temporarily unavailable. Please try again later.'
					: '助手暂时不可用，请稍后重试。',
				502,
				'assistant_unavailable',
				'Assistant Unavailable'
			);
		}

		return new Response(createEventStream(prepared, body.locale), {
			headers: {
				'content-type': 'text/event-stream; charset=utf-8',
				'cache-control': 'no-store, no-transform',
				'x-accel-buffering': 'no',
				vary: 'Cookie'
			}
		});
	}, context.request);

function createEventStream(
	prepared: PreparedAssistantResponse,
	locale: 'zh-CN' | 'en'
): ReadableStream<Uint8Array> {
	const encoder = new TextEncoder();
	return new ReadableStream({
		async start(controller) {
			const send = (event: Record<string, unknown>) => {
				controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
			};

			try {
				if (prepared.retrievalUsed) {
					send({
						type: 'status',
						stage: 'retrieved',
						message: locale === 'en'
							? `Found ${prepared.sources.length} relevant excerpt${prepared.sources.length === 1 ? '' : 's'}`
							: `已找到 ${prepared.sources.length} 个相关片段`
					});
					send({ type: 'sources', items: prepared.sources });
				}

				if (prepared.immediate) {
					send({ type: 'delta', text: prepared.immediate });
					send({ type: 'done' });
					controller.close();
					return;
				}

				send({
					type: 'status',
					stage: 'generating',
					message: locale === 'en' ? 'Organizing an answer' : '正在整理回答'
				});
				for await (const text of await prepared.deltas!) {
					send({ type: 'delta', text });
				}
				send({ type: 'done' });
				controller.close();
			} catch (error) {
				console.error('Assistant stream failed.', error);
				send({
					type: 'error',
					message: locale === 'en'
						? 'The response was interrupted. Please try again.'
						: '回答中断了，请重新尝试。'
				});
				controller.close();
			}
		}
	});
}
