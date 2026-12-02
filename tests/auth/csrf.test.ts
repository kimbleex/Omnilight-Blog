import { describe, expect, it } from 'vitest';

import { assertSafeRequestOrigin } from '../../src/server/auth/csrf';
import { CsrfError } from '../../src/server/auth/errors';

describe('request origin validation', () => {
	it('accepts safe methods without an Origin header', () => {
		expect(() =>
			assertSafeRequestOrigin(new Request('https://blog.example/api/auth/session'))
		).not.toThrow();
	});

	it('accepts same-origin mutations', () => {
		const request = new Request('https://blog.example/api/auth/logout', {
			method: 'POST',
			headers: { origin: 'https://blog.example', 'sec-fetch-site': 'same-origin' }
		});

		expect(() => assertSafeRequestOrigin(request)).not.toThrow();
	});

	it('uses the current request host instead of a configured host allowlist', () => {
		const request = new Request('http://127.0.0.1:4321/api/auth/login', {
			method: 'POST',
			headers: { origin: 'http://127.0.0.1:4321', 'sec-fetch-site': 'same-origin' }
		});

		expect(() => assertSafeRequestOrigin(request)).not.toThrow();
	});

	it('rejects missing, cross-origin, and cross-site mutation requests', () => {
		const missing = new Request('https://blog.example/api/auth/logout', { method: 'POST' });
		const foreign = new Request('https://blog.example/api/auth/logout', {
			method: 'POST',
			headers: { origin: 'https://evil.example' }
		});
		const crossSite = new Request('https://blog.example/api/auth/logout', {
			method: 'POST',
			headers: { origin: 'https://blog.example', 'sec-fetch-site': 'cross-site' }
		});

		expect(() => assertSafeRequestOrigin(missing)).toThrow(CsrfError);
		expect(() => assertSafeRequestOrigin(foreign)).toThrow(CsrfError);
		expect(() => assertSafeRequestOrigin(crossSite)).toThrow(CsrfError);
	});
});
