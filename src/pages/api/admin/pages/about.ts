import aboutMarkdown from '../../../../content/pages/about.md?raw';
import type { APIRoute } from 'astro';

import {
	handleApi,
	jsonResponse,
	parseJsonBody,
	requestMetadata,
	requireApiSession
} from '../../../../server/auth/http';
import {
	MAX_SITE_PAGE_REQUEST_BYTES,
	updateSitePageRequestSchema
} from '../../../../server/pages/contracts';
import { createRuntimeSitePageService } from '../../../../server/pages/runtime';
import { ABOUT_PAGE_KEY } from '../../../../server/pages/service';

export const prerender = false;

export const GET: APIRoute = (context) =>
	handleApi(async () => {
		requireApiSession(context, 'posts:write');
		return jsonResponse({
			page: await createRuntimeSitePageService(context.locals.database).getByKey(
				ABOUT_PAGE_KEY,
				aboutMarkdown
			)
		});
	}, context.request);

export const PATCH: APIRoute = (context) =>
	handleApi(async () => {
		const actor = requireApiSession(context, 'posts:write');
		const body = await parseJsonBody(context.request, updateSitePageRequestSchema, {
			maxBytes: MAX_SITE_PAGE_REQUEST_BYTES
		});
		const page = await createRuntimeSitePageService(context.locals.database).update(
			ABOUT_PAGE_KEY,
			body,
			actor,
			requestMetadata(context)
		);
		return jsonResponse({ page });
	}, context.request);
