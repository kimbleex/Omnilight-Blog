import type { APIRoute } from 'astro';

import {
	handleApi,
	jsonResponse,
	parseJsonBody,
	parseUuidParam,
	requestMetadata,
	requireApiSession
} from '../../../../server/auth/http';
import {
	deletePostRequestSchema,
	MAX_POST_REQUEST_BYTES,
	updatePostRequestSchema
} from '../../../../server/posts/contracts';
import { createRuntimePostService } from '../../../../server/posts/runtime';

export const prerender = false;

export const GET: APIRoute = (context) =>
	handleApi(async () => {
		requireApiSession(context, 'drafts:read');
		const postId = parseUuidParam(context.params.postId, 'postId');
		return jsonResponse({
			post: await createRuntimePostService(context.locals.database).getById(postId)
		});
	}, context.request);

export const PATCH: APIRoute = (context) =>
	handleApi(async () => {
		const actor = requireApiSession(context, 'posts:write');
		const postId = parseUuidParam(context.params.postId, 'postId');
		const body = await parseJsonBody(context.request, updatePostRequestSchema, {
			maxBytes: MAX_POST_REQUEST_BYTES
		});
		const post = await createRuntimePostService(context.locals.database).update(
			postId,
			body,
			actor,
			requestMetadata(context)
		);
		return jsonResponse({ post });
	}, context.request);

export const DELETE: APIRoute = (context) =>
	handleApi(async () => {
		const actor = requireApiSession(context, 'posts:write');
		const postId = parseUuidParam(context.params.postId, 'postId');
		const body = await parseJsonBody(context.request, deletePostRequestSchema);
		await createRuntimePostService(context.locals.database).delete(
			postId,
			body.contentVersion,
			actor,
			requestMetadata(context)
		);
		return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
	}, context.request);
