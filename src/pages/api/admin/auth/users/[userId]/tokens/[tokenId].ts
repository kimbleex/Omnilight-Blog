import type { APIRoute } from 'astro';

import {
	handleApi,
	parseUuidParam,
	requestMetadata,
	requireApiSession
} from '../../../../../../../server/auth/http';
import { createRuntimeAuthService } from '../../../../../../../server/auth/runtime';

export const prerender = false;

export const DELETE: APIRoute = (context) =>
	handleApi(async () => {
		const actor = requireApiSession(context, 'credentials:manage');
		const userId = parseUuidParam(context.params.userId, 'userId');
		const tokenId = parseUuidParam(context.params.tokenId, 'tokenId');

		await createRuntimeAuthService(context.locals.database).deleteT1Credential(
			userId,
			tokenId,
			actor,
			requestMetadata(context)
		);

		return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
	}, context.request);
