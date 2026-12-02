import { defineMiddleware } from 'astro:middleware';
import { isAgentAssistantEnabled } from './config/deployment';

import { clearSessionCookie, SESSION_COOKIE_NAME } from './server/auth/cookies';
import { assertSafeRequestOrigin } from './server/auth/csrf';
import { ForbiddenError, UnauthorizedError } from './server/auth/errors';
import { problemResponse } from './server/auth/http';
import { hasCapability } from './server/auth/permissions';
import { createRuntimeAuthService, getRuntimeBindings } from './server/auth/runtime';
import { getDatabaseConnection } from './server/db/client';

const AUTH_API_PREFIXES = ['/api/auth/', '/api/admin/', '/api/assistant/'];

export const onRequest = defineMiddleware(async (context, next) => {
	if (!isAgentAssistantEnabled && [
		'/assistant', '/admin/assistant', '/admin/vectors',
		'/api/assistant', '/api/admin/vectors'
	].some((prefix) => isPathWithin(context.url.pathname, prefix))) {
		return new Response('Not found', { status: 404 });
	}
	const bindings = getRuntimeBindings();
	const databaseConnection = getDatabaseConnection(bindings, { maxConnections: 1 });
	context.locals.database = databaseConnection.db;
	try {
		context.locals.auth = { role: 't2', session: null };
		const pathname = context.url.pathname;
		const rawSessionToken = context.cookies.get(SESSION_COOKIE_NAME)?.value;

		try {
			if (rawSessionToken) {
				const session = await createRuntimeAuthService(
					context.locals.database,
					bindings
				).authenticateSession(rawSessionToken);

				if (session) {
					context.locals.auth = { role: session.role, session };
				} else {
					clearSessionCookie(context.cookies);
				}
			}

			if (AUTH_API_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
				assertSafeRequestOrigin(context.request);
			}

			assertRouteAccess(pathname, context.locals.auth);
		} catch (error) {
			if (pathname.startsWith('/api/')) {
				return problemResponse(error, context.request);
			}

			if (error instanceof UnauthorizedError || error instanceof ForbiddenError) {
				const returnTo = `${pathname}${context.url.search}`;
				return context.redirect(`/?auth=required&returnTo=${encodeURIComponent(returnTo)}`, 303);
			}

			throw error;
		}

		const response = await next();

		if (
			isPathWithin(pathname, '/admin') ||
			isPathWithin(pathname, '/assistant') ||
			isPathWithin(pathname, '/api/auth') ||
			isPathWithin(pathname, '/api/admin') ||
			isPathWithin(pathname, '/api/assistant')
		) {
			const headers = new Headers(response.headers);
			headers.set('cache-control', 'no-store');
			headers.set('vary', appendHeaderToken(headers.get('vary'), 'Cookie'));
			headers.set('content-security-policy', "base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'self'");
			headers.set('cross-origin-opener-policy', 'same-origin');
			headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=()');
			headers.set('referrer-policy', 'no-referrer');
			headers.set('x-content-type-options', 'nosniff');
			headers.set('x-frame-options', 'DENY');

			if (context.url.protocol === 'https:') {
				headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
			}

			return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
		}

		return response;
	} finally {
		await databaseConnection.close();
	}
});

function assertRouteAccess(pathname: string, auth: App.Locals['auth']): void {
	if (isPathWithin(pathname, '/admin/login') || isPathWithin(pathname, '/api/auth')) {
		return;
	}

	const needsAi =
		isPathWithin(pathname, '/assistant') ||
		isPathWithin(pathname, '/admin/assistant') ||
		isPathWithin(pathname, '/api/assistant');

	if (needsAi && !hasCapability(auth.role, 'ai:use')) {
		throw auth.session ? new ForbiddenError() : new UnauthorizedError();
	}

	const needsT0 =
		(isPathWithin(pathname, '/admin') && !isPathWithin(pathname, '/admin/assistant')) ||
		isPathWithin(pathname, '/api/admin');

	if (needsT0 && auth.role !== 't0') {
		throw auth.session ? new ForbiddenError() : new UnauthorizedError();
	}
}

function isPathWithin(pathname: string, prefix: string): boolean {
	return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function appendHeaderToken(current: string | null, token: string): string {
	const tokens = new Set(
		(current ?? '')
			.split(',')
			.map((value) => value.trim())
			.filter(Boolean)
	);
	tokens.add(token);
	return [...tokens].join(', ');
}
