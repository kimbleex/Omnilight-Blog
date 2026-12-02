import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { REMOTE_CONFIG } from '../../../../config';
import { adminDatabaseUrl, directDatabaseUrl } from '../config';

export const DATABASE_NAME = REMOTE_CONFIG.database.name;

export function loadLocalEnvironment(): void {
	const envPath = resolve('.env');

	if (existsSync(envPath)) {
		loadEnvFile(envPath);
	}
}

export function localDatabaseUrl(target: 'application' | 'admin' = 'application'): string {
	const secrets = { DATABASE_PASSWORD: process.env.DATABASE_PASSWORD };
	return target === 'application' ? directDatabaseUrl(secrets) : adminDatabaseUrl(secrets);
}
