import { ForbiddenError, UnauthorizedError } from './errors';
import type { AuthRole, Capability, RequestAuth } from './types';

const ROLE_CAPABILITIES: Record<AuthRole, ReadonlySet<Capability>> = {
	t0: new Set([
		'ai:use',
		'posts:read-published',
		'drafts:read',
		'posts:write',
		'site:manage',
		'assets:write',
		'credentials:manage',
		'audit:read'
	]),
	t1: new Set(['ai:use', 'posts:read-published']),
	t2: new Set(['posts:read-published'])
};

export function capabilitiesFor(role: AuthRole): Capability[] {
	return [...ROLE_CAPABILITIES[role]];
}

export function hasCapability(role: AuthRole, capability: Capability): boolean {
	return ROLE_CAPABILITIES[role].has(capability);
}

export function requireCapability(auth: RequestAuth, capability: Capability): void {
	if (!auth.session) {
		throw new UnauthorizedError();
	}

	if (!hasCapability(auth.role, capability)) {
		throw new ForbiddenError();
	}
}
