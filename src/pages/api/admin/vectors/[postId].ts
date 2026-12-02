import type { APIRoute } from 'astro';

import { AuthError } from '../../../../server/auth/errors';
import {
	handleApi,
	jsonResponse,
	parseUuidParam,
	requestMetadata,
	requireApiSession
} from '../../../../server/auth/http';
import { createRuntimeIndexingService } from '../../../../server/indexing/runtime';

export const prerender = false;

export const POST: APIRoute = (context) =>
	handleApi(async () => {
		const actor = requireApiSession(context, 'posts:write');
		const postId = parseUuidParam(context.params.postId, 'postId');
		try {
			const indexing = await createRuntimeIndexingService(context.locals.database).indexPost(postId, {
				userId: actor.userId,
				requestId: requestMetadata(context).requestId
			});
			return jsonResponse({ indexing });
		} catch (error) {
			throw publicIndexingError(error);
		}
	}, context.request);

export const DELETE: APIRoute = (context) =>
	handleApi(async () => {
		const actor = requireApiSession(context, 'posts:write');
		const postId = parseUuidParam(context.params.postId, 'postId');
		try {
			await createRuntimeIndexingService(context.locals.database).purgePost(postId, {
				userId: actor.userId,
				requestId: requestMetadata(context).requestId
			});
			return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
		} catch (error) {
			throw publicIndexingError(error);
		}
	}, context.request);

function publicIndexingError(error: unknown): AuthError {
	if (error instanceof AuthError) return error;
	const detail = error instanceof Error ? error.message : '向量库操作失败。';
	return new AuthError(detail, 502, 'vector_operation_failed', 'Vector operation failed');
}
