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
		return jsonResponse({ categories: result.categories });
	}, context.request);

export const POST: APIRoute = (context) =>
	handleApi(async () => {
		const actor = requireApiSession(context, 'posts:write');
		const body = await parseJsonBody(context.request, createTaxonomyRequestSchema);
		const category = await createRuntimeTaxonomyService(context.locals.database).createCategory(
			body,
			actor,
			requestMetadata(context)
		);
		return jsonResponse({ category }, { status: 201 });
	}, context.request);
