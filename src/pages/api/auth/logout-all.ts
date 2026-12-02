import type { APIRoute } from 'astro';

import { clearSessionCookie } from '../../../server/auth/cookies';
import { UnauthorizedError } from '../../../server/auth/errors';
import { handleApi, requestMetadata } from '../../../server/auth/http';
import { createRuntimeAuthService } from '../../../server/auth/runtime';

export const prerender = false;

export const POST: APIRoute = (context) =>
	handleApi(async () => {
		const session = context.locals.auth.session;

		if (!session) {
			throw new UnauthorizedError();
		}

		await createRuntimeAuthService(context.locals.database).logoutAll(
			session,
			requestMetadata(context)
		);
		clearSessionCookie(context.cookies);
		return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
	}, context.request);
