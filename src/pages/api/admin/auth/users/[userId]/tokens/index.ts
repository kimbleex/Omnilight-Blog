import type { APIRoute } from 'astro';

import { createLoginTokenRequestSchema } from '../../../../../../../server/auth/contracts';
import {
	handleApi,
	jsonResponse,
	parseJsonBody,
	parseUuidParam,
	requestMetadata,
	requireApiSession
} from '../../../../../../../server/auth/http';
import { createRuntimeAuthService } from '../../../../../../../server/auth/runtime';

export const prerender = false;

export const POST: APIRoute = (context) =>
	handleApi(async () => {
		const actor = requireApiSession(context, 'credentials:manage');
		const userId = parseUuidParam(context.params.userId, 'userId');

		const body = await parseJsonBody(context.request, createLoginTokenRequestSchema);
		const credential = await createRuntimeAuthService(context.locals.database).issueT1Credential(
			userId,
			body.name,
			body.expiresInDays,
			actor,
			requestMetadata(context)
		);

		return jsonResponse({ credential }, { status: 201 });
	}, context.request);
