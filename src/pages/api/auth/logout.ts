import type { APIRoute } from 'astro';

import { clearSessionCookie, SESSION_COOKIE_NAME } from '../../../server/auth/cookies';
import { handleApi } from '../../../server/auth/http';
import { requestMetadata } from '../../../server/auth/http';
import { createRuntimeAuthService } from '../../../server/auth/runtime';

export const prerender = false;

export const POST: APIRoute = (context) =>
	handleApi(async () => {
		await createRuntimeAuthService(context.locals.database).logout(
			context.cookies.get(SESSION_COOKIE_NAME)?.value,
			context.locals.auth.session,
			requestMetadata(context)
		);
		clearSessionCookie(context.cookies);
		return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
	}, context.request);
