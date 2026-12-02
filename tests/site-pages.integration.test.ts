import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ConflictError } from '../src/server/auth/errors';
import type { AuthSession } from '../src/server/auth/types';
import { createDatabaseConnection, type DatabaseConnection } from '../src/server/db/client';
import { authUsers } from '../src/server/db/schema';
import { loadLocalEnvironment, localDatabaseUrl } from '../src/server/db/scripts/config';
import { SitePageRepository } from '../src/server/pages/repository';
import { SitePageService } from '../src/server/pages/service';

describe('database-backed site page editing', () => {
	let connection: DatabaseConnection;
	let service: SitePageService;
	let actor: AuthSession;
	const suffix = crypto.randomUUID();
	const pageKey = `page-test-${suffix}`;
	const requestPrefix = `page-test-${suffix}`;

	beforeAll(async () => {
		loadLocalEnvironment();
		connection = createDatabaseConnection(localDatabaseUrl(), {
			maxConnections: 1
		});
		service = new SitePageService(new SitePageRepository(connection.db));
		const [user] = await connection.db
			.insert(authUsers)
			.values({ displayName: `Page test ${suffix}`, role: 't1' })
			.returning({ id: authUsers.id });

		if (!user) throw new Error('Failed to create the site page test actor.');
		actor = {
			userId: user.id,
			displayName: `Page test ${suffix}`,
			role: 't1',
			authVersion: 1,
			sessionId: crypto.randomUUID(),
			authTokenId: crypto.randomUUID(),
			expiresAt: new Date('2035-01-01T00:00:00.000Z')
		};
	});

	afterAll(async () => {
		await connection.client`DELETE FROM audit_logs WHERE request_id LIKE ${`${requestPrefix}%`}`;
		await connection.client`DELETE FROM site_pages WHERE page_key = ${pageKey}`;
		await connection.client`DELETE FROM auth_users WHERE id = ${actor.userId}`;
		await connection.close();
	});

	it('falls back to source content, saves versions, and rejects stale writes', async () => {
		const fallback = await service.getByKey(pageKey, '# Default page\n\n## Fallback section');
		expect(fallback.contentVersion).toBe(0);
		expect(fallback.contentMd).toContain('Default page');
		expect(fallback.toc).toHaveLength(1);

		const created = await service.update(
			pageKey,
			{ contentMd: '# Saved page\n\n## First section', contentVersion: fallback.contentVersion },
			actor,
			{ requestId: `${requestPrefix}-create` }
		);
		expect(created.contentVersion).toBe(1);
		expect(created.contentHtml).toContain('Saved page');

		const updated = await service.update(
			pageKey,
			{ contentMd: '# Updated page\n\n## Second section', contentVersion: created.contentVersion },
			actor,
			{ requestId: `${requestPrefix}-update` }
		);
		expect(updated.contentVersion).toBe(2);
		expect((await service.getByKey(pageKey, 'unused')).contentMd).toContain('Updated page');

		await expect(
			service.update(
				pageKey,
				{ contentMd: '# Stale page', contentVersion: created.contentVersion },
				actor,
				{ requestId: `${requestPrefix}-stale` }
			)
		).rejects.toBeInstanceOf(ConflictError);
	});
});
