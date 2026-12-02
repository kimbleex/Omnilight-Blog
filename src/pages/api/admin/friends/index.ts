import type { APIRoute } from 'astro';

import {
	handleApi,
	jsonResponse,
	parseJsonBody,
	requestMetadata,
	requireApiSession
} from '../../../../server/auth/http';
import { createFriendRequestSchema } from '../../../../server/friends/contracts';
import { createRuntimeFriendService } from '../../../../server/friends/runtime';

export const prerender = false;

export const GET: APIRoute = (context) =>
	handleApi(async () => {
		requireApiSession(context, 'site:manage');
		const service = await createRuntimeFriendService(context.locals.database);
		try {
			return jsonResponse({ friends: await service.listAdmin() });
		} finally {
			service.close();
		}
	}, context.request);

export const POST: APIRoute = (context) =>
	handleApi(async () => {
		const actor = requireApiSession(context, 'site:manage');
		const input = await parseJsonBody(context.request, createFriendRequestSchema, {
			maxBytes: 16 * 1024
		});
		const service = await createRuntimeFriendService(context.locals.database);
		try {
			const friend = await service.create(input, actor, requestMetadata(context));
			return jsonResponse({ friend }, { status: 201 });
		} finally {
			service.close();
		}
	}, context.request);
