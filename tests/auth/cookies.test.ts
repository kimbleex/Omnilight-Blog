import type { AstroCookies, AstroCookieSetOptions } from 'astro';
import { describe, expect, it } from 'vitest';

import {
	clearSessionCookie,
	SESSION_COOKIE_NAME,
	setSessionCookie
} from '../../src/server/auth/cookies';

describe('session cookies', () => {
	it('sets a __Host cookie with strict browser protections', () => {
		let captured:
			| { name: string; value: unknown; options: AstroCookieSetOptions | undefined }
			| undefined;
		const cookies = {
			set(name: string, value: unknown, options?: AstroCookieSetOptions) {
				captured = { name, value, options };
			}
		} as unknown as AstroCookies;
		const expiresAt = new Date('2030-01-01T00:00:00.000Z');

		setSessionCookie(cookies, 'session-token', expiresAt);

		expect(captured).toEqual({
			name: SESSION_COOKIE_NAME,
			value: 'session-token',
			options: {
				httpOnly: true,
				secure: true,
				sameSite: 'strict',
				path: '/',
				expires: expiresAt
			}
		});
	});

	it('clears the same protected cookie', () => {
		let deletedName: string | undefined;
		const cookies = {
			delete(name: string) {
				deletedName = name;
			}
		} as unknown as AstroCookies;

		clearSessionCookie(cookies);
		expect(deletedName).toBe(SESSION_COOKIE_NAME);
	});
});
