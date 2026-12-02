import type { APIRoute } from 'astro';

import { loginRequestSchema } from '../../../server/auth/contracts';
import { setSessionCookie } from '../../../server/auth/cookies';
import { assertSafeRequestOrigin } from '../../../server/auth/csrf';
import { handleApi, jsonResponse, parseJsonBody, requestMetadata } from '../../../server/auth/http';
import { capabilitiesFor } from '../../../server/auth/permissions';
import { createRuntimeAuthService, getRuntimeBindings } from '../../../server/auth/runtime';

export const prerender = false;

export const POST: APIRoute = (context) =>
	handleApi(async () => {
		const bindings = getRuntimeBindings();
		assertSafeRequestOrigin(context.request);
		const body = await parseJsonBody(context.request, loginRequestSchema);
		const result = await createRuntimeAuthService(context.locals.database, bindings).login(
			body.token,
			requestMetadata(context),
			body.displayName
		);
		setSessionCookie(context.cookies, result.sessionToken, result.session.expiresAt);

		return jsonResponse({
			authenticated: true,
			user: {
				id: result.session.userId,
				displayName: result.session.displayName,
				role: result.session.role
			},
			capabilities: capabilitiesFor(result.session.role),
			expiresAt: result.session.expiresAt.toISOString()
		});
	}, context.request);
