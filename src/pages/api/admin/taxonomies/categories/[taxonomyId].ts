import type { APIRoute } from 'astro';

import {
	handleApi,
	jsonResponse,
	parseUuidParam,
	requestMetadata,
	requireApiSession
} from '../../../../../server/auth/http';
import { createRuntimeTaxonomyService } from '../../../../../server/taxonomies/runtime';

export const prerender = false;

export const DELETE: APIRoute = (context) =>
	handleApi(async () => {
		const actor = requireApiSession(context, 'posts:write');
		const taxonomyId = parseUuidParam(context.params.taxonomyId, 'taxonomyId');
		const detachedPostCount = await createRuntimeTaxonomyService(
			context.locals.database
		).deleteCategory(taxonomyId, actor, requestMetadata(context));
		return jsonResponse({ detachedPostCount });
	}, context.request);
