import { describe, expect, it } from 'vitest';
import type { RemoteConfig } from '../src/config/types';
import { adminDatabaseUrl, directDatabaseUrl, runtimeDatabaseUrl } from '../src/server/db/config';

function config(): RemoteConfig['database'] {
	return {
		name: 'blog',
		adminDatabase: 'postgres',
		hyperdrive: { enabled: false, id: '' },
		direct: { host: 'db.example.com', port: 5433, user: 'blog@user', sslMode: 'require' }
	};
}

describe('database connection selection', () => {
	it('ignores a stale Hyperdrive binding when disabled and encodes direct credentials', () => {
		const url = new URL(runtimeDatabaseUrl({
			DATABASE_PASSWORD: 'p@ss:/?#%',
			HYPERDRIVE: { connectionString: 'postgresql://stale/database' }
		}, config()));
		expect(url.hostname).toBe('db.example.com');
		expect(url.port).toBe('5433');
		expect(decodeURIComponent(url.username)).toBe('blog@user');
		expect(decodeURIComponent(url.password)).toBe('p@ss:/?#%');
		expect(url.pathname).toBe('/blog');
		expect(url.searchParams.get('sslmode')).toBe('require');
	});

	it('ignores legacy connection URLs and builds the maintenance database URL from config', () => {
		const bindings = { DATABASE_PASSWORD: 'password', DATABASE_URL: 'postgresql://stale/old' };
		expect(new URL(runtimeDatabaseUrl(bindings, config())).hostname).toBe('db.example.com');
		const admin = new URL(adminDatabaseUrl(bindings, config()));
		expect(admin.pathname).toBe('/postgres');
		expect(admin.hostname).toBe('db.example.com');
	});

	it('requires the Hyperdrive binding when enabled instead of silently using direct credentials', () => {
		const database = config();
		database.hyperdrive = { enabled: true, id: 'example' };
		expect(runtimeDatabaseUrl({
			HYPERDRIVE: { connectionString: 'postgresql://hyperdrive/blog' }
		}, database)).toBe('postgresql://hyperdrive/blog');
		expect(() => runtimeDatabaseUrl({ DATABASE_PASSWORD: 'password' }, database))
			.toThrow('HYPERDRIVE binding is missing');
		expect(directDatabaseUrl({ DATABASE_PASSWORD: 'local-password' }, database))
			.toContain('db.example.com:5433');
	});

	it('rejects incomplete direct configuration and invalid ports without echoing secrets', () => {
		expect(() => directDatabaseUrl({}, config())).toThrow('DATABASE_PASSWORD');
		const database = config();
		database.direct.host = '';
		expect(() => directDatabaseUrl({ DATABASE_PASSWORD: 'secret' }, database)).toThrow('database.direct');
		database.direct.host = 'db.example.com';
		database.direct.port = 0;
		expect(() => directDatabaseUrl({ DATABASE_PASSWORD: 'secret' }, database)).toThrow('port');
	});
});
