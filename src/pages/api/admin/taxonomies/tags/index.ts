import type { APIRoute } from 'astro';

import {
	handleApi,
	jsonResponse,
	parseJsonBody,
	requestMetadata,
	requireApiSession
} from '../../../../../server/auth/http';
import { createTaxonomyRequestSchema } from '../../../../../server/taxonomies/contracts';
import { createRuntimeTaxonomyService } from '../../../../../server/taxonomies/runtime';

export const prerender = false;

export const GET: APIRoute = (context) =>
	handleApi(async () => {
		requireApiSession(context, 'drafts:read');
		const result = await createRuntimeTaxonomyService(context.locals.database).listAdmin();
		return jsonResponse({ tags: result.tags });
	}, context.request);

export const POST: APIRoute = (context) =>
	handleApi(async () => {
		const actor = requireApiSession(context, 'posts:write');
		const body = await parseJsonBody(context.request, createTaxonomyRequestSchema);
		const tag = await createRuntimeTaxonomyService(context.locals.database).createTag(
			body,
			actor,
			requestMetadata(context)
		);
		return jsonResponse({ tag }, { status: 201 });
	}, context.request);
