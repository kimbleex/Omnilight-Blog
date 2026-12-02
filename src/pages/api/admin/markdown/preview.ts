import type { APIRoute } from 'astro';

import {
	handleApi,
	jsonResponse,
	parseJsonBody,
	requireApiSession
} from '../../../../server/auth/http';
import {
	MAX_POST_REQUEST_BYTES,
	previewMarkdownRequestSchema
} from '../../../../server/posts/contracts';
import { createRuntimePostService } from '../../../../server/posts/runtime';

export const prerender = false;

export const POST: APIRoute = (context) =>
	handleApi(async () => {
		requireApiSession(context, 'posts:write');
		const body = await parseJsonBody(context.request, previewMarkdownRequestSchema, {
			maxBytes: MAX_POST_REQUEST_BYTES
		});
		return jsonResponse(await createRuntimePostService(context.locals.database).preview(body.contentMd));
	}, context.request);
