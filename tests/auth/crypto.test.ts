import { describe, expect, it } from 'vitest';

import {
	constantTimeEqual,
	generateLoginToken,
	generateSessionToken,
	isSessionToken,
	parseLoginTokenId,
	sha256Hex
} from '../../src/server/auth/crypto';

describe('authentication cryptography', () => {
	it('generates parseable high-entropy login tokens and stores a digest', async () => {
		const token = await generateLoginToken();

		expect(parseLoginTokenId(token.rawToken)).toBe(token.id);
		expect(token.tokenHash).toBe(await sha256Hex(token.rawToken));
		expect(token.tokenHash).toHaveLength(64);
		expect(token.tokenHash).not.toContain(token.rawToken);
	});

	it('generates session tokens with the expected format', () => {
		const first = generateSessionToken();
		const second = generateSessionToken();

		expect(isSessionToken(first)).toBe(true);
		expect(first).not.toBe(second);
		expect(isSessionToken('short')).toBe(false);
	});

	it('compares equal and unequal values without early length exits', () => {
		expect(constantTimeEqual('a'.repeat(64), 'a'.repeat(64))).toBe(true);
		expect(constantTimeEqual('a'.repeat(64), 'b'.repeat(64))).toBe(false);
		expect(constantTimeEqual('short', 'longer')).toBe(false);
	});
});
