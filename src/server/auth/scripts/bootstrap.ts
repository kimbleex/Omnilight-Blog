import { createDatabaseConnection } from '../../db/client';
import { loadLocalEnvironment, localDatabaseUrl } from '../../db/scripts/config';
import { getAuthConfig, LOCAL_SITE_URL } from '../config';
import { localLoginRateLimiter } from '../rate-limit';
import { PostgresAuthRepository } from '../repository';
import { AuthService } from '../service';

function argumentValue(name: string): string | undefined {
	const equalsArgument = process.argv.find((argument) => argument.startsWith(`${name}=`));

	if (equalsArgument) {
		return equalsArgument.slice(name.length + 1);
	}

	const index = process.argv.indexOf(name);
	return index >= 0 ? process.argv[index + 1] : undefined;
}

async function main(): Promise<void> {
	loadLocalEnvironment();
	const connection = createDatabaseConnection(localDatabaseUrl(), {
		maxConnections: 1
	});

	try {
		const config = getAuthConfig({
			SITE_URL: LOCAL_SITE_URL,
			AUTH_HASH_KEY: process.env.AUTH_HASH_KEY
		});
		const service = new AuthService({
			repository: new PostgresAuthRepository(connection.db),
			config,
			rateLimiter: localLoginRateLimiter
		});
		const credential = await service.bootstrapT0(
			argumentValue('--name')?.trim() || 'Omnilight Admin',
			process.argv.includes('--rotate')
		);

		console.log('T0 login token (shown once):');
		console.log(credential.token);
		console.log('Store it in a password manager. The database contains only its SHA-256 digest.');
	} finally {
		await connection.close();
	}
}

main().catch((error: unknown) => {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
});
