import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import postgres, { type Sql } from 'postgres';

import { DATABASE_NAME, loadLocalEnvironment, localDatabaseUrl } from './config';

const scriptsDirectory = dirname(fileURLToPath(import.meta.url));
const sqlDirectory = join(scriptsDirectory, '..', 'sql');
const migrationsDirectory = join(sqlDirectory, 'migrations');
const migrationLockName = 'omnilight_schema_migrations';

function createClient(connectionString: string): Sql {
	return postgres(connectionString, {
		max: 1,
		connect_timeout: 10,
		idle_timeout: 20,
		prepare: false,
		onnotice: () => undefined
	});
}

async function createDatabaseIfMissing(admin: Sql): Promise<boolean> {
	await admin`SELECT pg_advisory_lock(hashtext(${`${migrationLockName}:create-database`}))`;

	try {
		const existing = await admin<{ exists: boolean }[]>`
			SELECT EXISTS(SELECT 1 FROM pg_database WHERE datname = ${DATABASE_NAME}) AS exists
		`;

		if (existing[0]?.exists) {
			return false;
		}

		const createDatabaseSql = await readFile(join(sqlDirectory, '000_create_database.sql'), 'utf8');
		await admin.unsafe(createDatabaseSql);
		return true;
	} finally {
		await admin`SELECT pg_advisory_unlock(hashtext(${`${migrationLockName}:create-database`}))`;
	}
}

async function applyMigrations(database: Sql): Promise<number> {
	const migrationTableSql = await readFile(join(sqlDirectory, '001_migration_table.sql'), 'utf8');
	await database.unsafe(migrationTableSql);
	await database`SELECT pg_advisory_lock(hashtext(${migrationLockName}))`;

	let appliedCount = 0;

	try {
		const migrationNames = (await readdir(migrationsDirectory))
			.filter((name) => name.endsWith('.sql'))
			.sort();

		for (const name of migrationNames) {
			const migrationSql = await readFile(join(migrationsDirectory, name), 'utf8');
			const checksum = createHash('sha256').update(migrationSql).digest('hex');
			const applied = await database<{ checksum: string }[]>`
				SELECT checksum
				FROM omnilight_schema_migrations
				WHERE name = ${name}
			`;

			if (applied[0]) {
				if (applied[0].checksum !== checksum) {
					throw new Error(
						`Migration ${name} was modified after being applied. Add a new migration instead.`
					);
				}

				continue;
			}

			await database.begin(async (transaction) => {
				await transaction.unsafe(migrationSql);
				await transaction`
					INSERT INTO omnilight_schema_migrations (name, checksum)
					VALUES (${name}, ${checksum})
				`;
			});

			appliedCount += 1;
		}

		return appliedCount;
	} finally {
		await database`SELECT pg_advisory_unlock(hashtext(${migrationLockName}))`;
	}
}

async function main(): Promise<void> {
	loadLocalEnvironment();

	const adminUrl = localDatabaseUrl('admin');
	const targetUrl = localDatabaseUrl();

	const admin = createClient(adminUrl);
	let databaseCreated = false;

	try {
		databaseCreated = await createDatabaseIfMissing(admin);
	} finally {
		await admin.end({ timeout: 5 });
	}

	const database = createClient(targetUrl);

	try {
		const migrationCount = await applyMigrations(database);
		console.log(
			`Database ${DATABASE_NAME}: ${databaseCreated ? 'created' : 'already exists'}; ` +
				`${migrationCount} migration(s) applied.`
		);
	} finally {
		await database.end({ timeout: 5 });
	}
}

main().catch((error: unknown) => {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
});
