import type { APIRoute } from 'astro';

import {
	handleApi,
	jsonResponse,
	parseJsonBody,
	requestMetadata,
	requireApiSession
} from '../../../server/auth/http';
import { updateSiteConfigRequestSchema } from '../../../server/site-config/contracts';
import { createRuntimeSiteConfigService } from '../../../server/site-config/runtime';

export const prerender = false;

export const GET: APIRoute = (context) =>
	handleApi(async () => {
		requireApiSession(context, 'site:manage');
		return jsonResponse({
			config: await createRuntimeSiteConfigService(context.locals.database).get()
		});
	}, context.request);

export const PATCH: APIRoute = (context) =>
	handleApi(async () => {
		const actor = requireApiSession(context, 'site:manage');
		const input = await parseJsonBody(context.request, updateSiteConfigRequestSchema);
		const config = await createRuntimeSiteConfigService(context.locals.database).update(
			input,
			actor,
			requestMetadata(context)
		);
		return jsonResponse({ config });
	}, context.request);
