import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { generateLoginToken } from '../../src/server/auth/crypto';
import { DisplayNameRequiredError, ForbiddenError, InvalidCredentialsError, RateLimitError } from '../../src/server/auth/errors';
import { PostgresAuthRepository } from '../../src/server/auth/repository';
import { AuthService } from '../../src/server/auth/service';
import { createDatabaseConnection, type DatabaseConnection } from '../../src/server/db/client';
import { loadLocalEnvironment, localDatabaseUrl } from '../../src/server/db/scripts/config';

describe('database-backed authentication', () => {
	let connection: DatabaseConnection;
	let repository: PostgresAuthRepository;

	beforeAll(() => {
		loadLocalEnvironment();
		connection = createDatabaseConnection(localDatabaseUrl(), {
			maxConnections: 1
		});
		repository = new PostgresAuthRepository(connection.db);
	});

	afterAll(async () => {
		await connection.client`DELETE FROM audit_logs WHERE request_id LIKE 'auth-test-%'`;
		await connection.client`DELETE FROM auth_users WHERE display_name LIKE 'Auth test %'`;
		await connection.close();
	});

	it('exchanges a T1 token for a revocable session without storing plaintext', async () => {
		const now = new Date('2030-01-01T00:00:00.000Z');
		const loginToken = await generateLoginToken();
		const user = await repository.createT1User(`Auth test ${crypto.randomUUID()}`, {
			id: loginToken.id,
			name: 'Integration test',
			tokenHash: loginToken.tokenHash,
			tokenPrefix: loginToken.tokenPrefix,
			expiresAt: new Date('2030-02-01T00:00:00.000Z')
		});
		const requestId = `auth-test-${crypto.randomUUID()}`;
		const service = new AuthService({
			repository,
			config: {
				siteOrigin: 'https://blog.example',
				hashKey: 'integration-test-key-that-is-at-least-32-characters',
				sessionTtlMs: 8 * 60 * 60 * 1000,
				sessionIdleTtlMs: 2 * 60 * 60 * 1000,
				sessionTouchIntervalMs: 5 * 60 * 1000,
				maximumActiveSessions: 10
			},
			rateLimiter: { limit: async () => ({ success: true }) },
			now: () => now
		});

		await expect(
			service.login(loginToken.rawToken, { requestId: `${requestId}-name-required` })
		).rejects.toBeInstanceOf(DisplayNameRequiredError);

		const login = await service.login(
			loginToken.rawToken,
			{
				ipAddress: '192.0.2.1',
				userAgent: 'Vitest',
				requestId
			},
			'Test reader'
		);
		const restored = await service.authenticateSession(login.sessionToken);
		const storedSecrets = await connection.client<{ token_hash: string }[]>`
			SELECT token_hash FROM auth_tokens WHERE user_id = ${user.id}
			UNION ALL
			SELECT token_hash FROM auth_sessions WHERE user_id = ${user.id}
		`;

		expect(login.session.role).toBe('t1');
		expect(login.session.displayName).toBe('Test reader');
		expect(restored?.userId).toBe(user.id);
		expect(restored?.displayName).toBe('Test reader');
		expect(storedSecrets).toHaveLength(2);
		expect(JSON.stringify(storedSecrets)).not.toContain(loginToken.rawToken);
		expect(JSON.stringify(storedSecrets)).not.toContain(login.sessionToken);
		await expect(
			service.createT1User('Not allowed', 'Primary', 30, login.session, { requestId })
		).rejects.toBeInstanceOf(ForbiddenError);

		await service.logout(login.sessionToken, login.session, { requestId });
		expect(await service.authenticateSession(login.sessionToken)).toBeNull();
	});

	it('returns one generic error for an invalid token', async () => {
		const requestId = `auth-test-invalid-${crypto.randomUUID()}`;
		const service = new AuthService({
			repository,
			config: {
				siteOrigin: 'https://blog.example',
				hashKey: 'integration-test-key-that-is-at-least-32-characters',
				sessionTtlMs: 1,
				sessionIdleTtlMs: 1,
				sessionTouchIntervalMs: 1,
				maximumActiveSessions: 1
			},
			rateLimiter: { limit: async () => ({ success: true }) }
		});

		await expect(
			service.login(`omni_${crypto.randomUUID()}.${'A'.repeat(43)}`, { requestId })
		).rejects.toBeInstanceOf(InvalidCredentialsError);
	});

	it('rate limits by token fingerprint instead of client IP', async () => {
		const rateLimitKeys: string[] = [];
		const service = new AuthService({
			repository,
			config: {
				siteOrigin: 'https://blog.example',
				hashKey: 'integration-test-key-that-is-at-least-32-characters',
				sessionTtlMs: 1,
				sessionIdleTtlMs: 1,
				sessionTouchIntervalMs: 1,
				maximumActiveSessions: 1
			},
			rateLimiter: {
				limit: async ({ key }) => {
					rateLimitKeys.push(key);
					return { success: false };
				}
			}
		});

		await expect(
			service.login('invalid', { ipAddress: '192.0.2.10' })
		).rejects.toBeInstanceOf(RateLimitError);
		await expect(
			service.login('invalid', { ipAddress: '198.51.100.20' })
		).rejects.toBeInstanceOf(RateLimitError);
		expect(rateLimitKeys).toHaveLength(2);
		expect(rateLimitKeys[0]).toBe(rateLimitKeys[1]);
	});
});
