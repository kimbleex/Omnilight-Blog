import type { APIRoute } from 'astro';

import { jsonResponse } from '../../../server/auth/http';
import { capabilitiesFor } from '../../../server/auth/permissions';

export const prerender = false;

export const GET: APIRoute = ({ locals }) => {
	const session = locals.auth.session;

	if (!session) {
		return jsonResponse({
			authenticated: false,
			role: 't2',
			capabilities: capabilitiesFor('t2')
		});
	}

	return jsonResponse({
		authenticated: true,
		user: {
			id: session.userId,
			displayName: session.displayName,
			role: session.role
		},
		capabilities: capabilitiesFor(session.role),
		expiresAt: session.expiresAt.toISOString()
	});
};
