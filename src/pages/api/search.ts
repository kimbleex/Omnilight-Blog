import type { APIRoute } from 'astro';

import { ValidationError } from '../../server/auth/errors';
import { handleApi, jsonResponse } from '../../server/auth/http';
import { publicSearchQuerySchema } from '../../server/posts/contracts';
import { createRuntimePostService } from '../../server/posts/runtime';

export const prerender = false;

export const GET: APIRoute = (context) =>
	handleApi(async () => {
		const parsed = publicSearchQuerySchema.safeParse({
			query: context.url.searchParams.get('q') ?? ''
		});
		if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message);

		const items = await createRuntimePostService(context.locals.database).searchPublished(parsed.data.query);
		return jsonResponse({ items });
	}, context.request);
