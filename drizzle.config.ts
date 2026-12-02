import { defineConfig } from 'drizzle-kit';
import { loadLocalEnvironment, localDatabaseUrl } from './src/server/db/scripts/config';

loadLocalEnvironment();
const databaseUrl = localDatabaseUrl();

export default defineConfig({
	dialect: 'postgresql',
	schema: './src/server/db/schema.ts',
	out: './src/server/db/sql/migrations',
	dbCredentials: {
		url: databaseUrl
	},
	strict: true,
	verbose: true
});
