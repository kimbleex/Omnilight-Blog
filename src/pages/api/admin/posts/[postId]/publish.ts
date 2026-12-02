import type { APIRoute } from 'astro';

import {
	handleApi,
	jsonResponse,
	parseJsonBody,
	parseUuidParam,
	requestMetadata,
	requireApiSession
} from '../../../../../server/auth/http';
import { publishPostRequestSchema } from '../../../../../server/posts/contracts';
import { createRuntimePostService } from '../../../../../server/posts/runtime';

export const prerender = false;

export const POST: APIRoute = (context) =>
	handleApi(async () => {
		const actor = requireApiSession(context, 'posts:write');
		const postId = parseUuidParam(context.params.postId, 'postId');
		const body = await parseJsonBody(context.request, publishPostRequestSchema);
		const result = await createRuntimePostService(context.locals.database).publish(
			postId,
			body.contentVersion,
			actor,
			requestMetadata(context)
		);
		return jsonResponse(result);
	}, context.request);
