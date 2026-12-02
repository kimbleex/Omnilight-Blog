import type { APIRoute } from 'astro';

import { ValidationError } from '../../../../server/auth/errors';
import {
	handleApi,
	jsonResponse,
	parseJsonBody,
	requestMetadata,
	requireApiSession
} from '../../../../server/auth/http';
import {
	createPostRequestSchema,
	MAX_POST_REQUEST_BYTES,
	postListQuerySchema
} from '../../../../server/posts/contracts';
import { createRuntimePostService } from '../../../../server/posts/runtime';

export const prerender = false;

export const GET: APIRoute = (context) =>
	handleApi(async () => {
		requireApiSession(context, 'drafts:read');
		const parsed = postListQuerySchema.safeParse({
			query: context.url.searchParams.get('query') ?? undefined,
			status: context.url.searchParams.get('status') ?? undefined,
			page: context.url.searchParams.get('page') ?? undefined,
			pageSize: context.url.searchParams.get('pageSize') ?? undefined
		});

		if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message);
		return jsonResponse(await createRuntimePostService(context.locals.database).listAdmin(parsed.data));
	}, context.request);

export const POST: APIRoute = (context) =>
	handleApi(async () => {
		const actor = requireApiSession(context, 'posts:write');
		const body = await parseJsonBody(context.request, createPostRequestSchema, {
			maxBytes: MAX_POST_REQUEST_BYTES
		});
		const post = await createRuntimePostService(context.locals.database).create(
			body,
			actor,
			requestMetadata(context)
		);
		return jsonResponse({ post }, { status: 201 });
	}, context.request);
