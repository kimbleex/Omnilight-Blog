import { describe, expect, it } from 'vitest';

import { ForbiddenError, UnauthorizedError } from '../../src/server/auth/errors';
import {
	capabilitiesFor,
	hasCapability,
	requireCapability
} from '../../src/server/auth/permissions';
import type { RequestAuth } from '../../src/server/auth/types';

describe('role capabilities', () => {
	it('allows T0 to administer content and credentials', () => {
		expect(hasCapability('t0', 'posts:write')).toBe(true);
		expect(hasCapability('t0', 'site:manage')).toBe(true);
		expect(hasCapability('t0', 'credentials:manage')).toBe(true);
		expect(hasCapability('t0', 'drafts:read')).toBe(true);
	});

	it('allows T1 to use AI but not read drafts or edit posts', () => {
		expect(capabilitiesFor('t1')).toEqual(['ai:use', 'posts:read-published']);
		expect(hasCapability('t1', 'drafts:read')).toBe(false);
		expect(hasCapability('t1', 'posts:write')).toBe(false);
	});

	it('gives anonymous T2 visitors public read access only', () => {
		expect(capabilitiesFor('t2')).toEqual(['posts:read-published']);
		expect(() =>
			requireCapability({ role: 't2', session: null }, 'ai:use')
		).toThrow(UnauthorizedError);
	});

	it('rejects an authenticated role that lacks a capability', () => {
		const auth = {
			role: 't1',
			session: {
				sessionId: crypto.randomUUID(),
				authTokenId: crypto.randomUUID(),
				userId: crypto.randomUUID(),
				displayName: 'Reader',
				role: 't1',
				authVersion: 1,
				expiresAt: new Date(Date.now() + 60_000)
			}
		} satisfies RequestAuth;

		expect(() => requireCapability(auth, 'posts:write')).toThrow(ForbiddenError);
	});
});
