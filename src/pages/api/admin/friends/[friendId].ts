import type { APIRoute } from 'astro';

import {
	handleApi,
	jsonResponse,
	parseJsonBody,
	parseUuidParam,
	requestMetadata,
	requireApiSession
} from '../../../../server/auth/http';
import { updateFriendRequestSchema } from '../../../../server/friends/contracts';
import { createRuntimeFriendService } from '../../../../server/friends/runtime';

export const prerender = false;

export const PATCH: APIRoute = (context) =>
	handleApi(async () => {
		const actor = requireApiSession(context, 'site:manage');
		const friendId = parseUuidParam(context.params.friendId, 'friendId');
		const input = await parseJsonBody(context.request, updateFriendRequestSchema, {
			maxBytes: 16 * 1024
		});
		const service = await createRuntimeFriendService(context.locals.database);
		try {
			const friend = await service.update(friendId, input, actor, requestMetadata(context));
			return jsonResponse({ friend });
		} finally {
			service.close();
		}
	}, context.request);

export const DELETE: APIRoute = (context) =>
	handleApi(async () => {
		const actor = requireApiSession(context, 'site:manage');
		const friendId = parseUuidParam(context.params.friendId, 'friendId');
		const service = await createRuntimeFriendService(context.locals.database);
		try {
			await service.delete(friendId, actor, requestMetadata(context));
			return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
		} finally {
			service.close();
		}
	}, context.request);
