import type { APIRoute } from 'astro';

import { updateT1UserRequestSchema } from '../../../../../server/auth/contracts';
import {
	handleApi,
	jsonResponse,
	parseJsonBody,
	parseUuidParam,
	requestMetadata,
	requireApiSession
} from '../../../../../server/auth/http';
import { createRuntimeAuthService } from '../../../../../server/auth/runtime';

export const prerender = false;

export const PATCH: APIRoute = (context) =>
	handleApi(async () => {
		const actor = requireApiSession(context, 'credentials:manage');
		const userId = parseUuidParam(context.params.userId, 'userId');

		const body = await parseJsonBody(context.request, updateT1UserRequestSchema);
		const user = await createRuntimeAuthService(context.locals.database).updateT1User(
			userId,
			body,
			actor,
			requestMetadata(context)
		);

		return jsonResponse({ user });
	}, context.request);
