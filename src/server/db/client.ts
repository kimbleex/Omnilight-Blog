import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';

import * as schema from './schema';
import { runtimeDatabaseUrl, type DatabaseEnvironment } from './config';

export type Database = PostgresJsDatabase<typeof schema>;

export interface DatabaseBindings extends DatabaseEnvironment {}

export interface DatabaseConnection {
	db: Database;
	client: Sql;
	close: () => Promise<void>;
}

export interface ConnectionOptions {
	maxConnections?: number;
	connectTimeoutSeconds?: number;
}

export function createDatabaseConnection(
	connectionString: string,
	options: ConnectionOptions = {}
): DatabaseConnection {
	if (!connectionString) {
		throw new Error('A PostgreSQL connection string is required.');
	}

	const client = postgres(connectionString, {
		max: options.maxConnections ?? 5,
		connect_timeout: options.connectTimeoutSeconds ?? 10,
		idle_timeout: 20,
		prepare: false,
		fetch_types: false
	});

	return {
		db: drizzle(client, { schema }),
		client,
		close: () => client.end({ timeout: 5 })
	};
}

export function getDatabaseConnection(
	bindings: DatabaseBindings,
	options: ConnectionOptions = {}
): DatabaseConnection {
	return createDatabaseConnection(runtimeDatabaseUrl(bindings), options);
}
