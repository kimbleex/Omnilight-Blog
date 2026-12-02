import type { APIRoute } from 'astro';

import { createT1UserRequestSchema } from '../../../../../server/auth/contracts';
import {
	handleApi,
	jsonResponse,
	parseJsonBody,
	requestMetadata,
	requireApiSession
} from '../../../../../server/auth/http';
import { createRuntimeAuthService } from '../../../../../server/auth/runtime';

export const prerender = false;

export const GET: APIRoute = (context) =>
	handleApi(async () => {
		requireApiSession(context, 'credentials:manage');
		return jsonResponse({
			users: await createRuntimeAuthService(context.locals.database).listT1Users()
		});
	}, context.request);

export const POST: APIRoute = (context) =>
	handleApi(async () => {
		const actor = requireApiSession(context, 'credentials:manage');
		const body = await parseJsonBody(context.request, createT1UserRequestSchema);
		const created = await createRuntimeAuthService(context.locals.database).createT1User(
			body.displayName,
			body.tokenName,
			body.expiresInDays,
			actor,
			requestMetadata(context)
		);

		return jsonResponse(created, { status: 201 });
	}, context.request);
