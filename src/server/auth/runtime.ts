import { env } from 'cloudflare:workers';
import { SITE_URL } from '../../../config';

import type { Database } from '../db/client';
import { getAuthConfig, LOCAL_SITE_URL } from './config';
import { ConfigurationError } from './errors';
import { localLoginRateLimiter } from './rate-limit';
import { PostgresAuthRepository } from './repository';
import { AuthService } from './service';
import type { AuthRuntimeBindings } from './types';

export function getRuntimeBindings(): AuthRuntimeBindings {
	return {
		...env as unknown as AuthRuntimeBindings,
		SITE_URL: import.meta.env.DEV ? LOCAL_SITE_URL : SITE_URL
	};
}

export function createRuntimeAuthService(
	database: Database,
	bindings: AuthRuntimeBindings = getRuntimeBindings()
): AuthService {
	const config = getAuthConfig(bindings);
	const isLocal = new URL(config.siteOrigin).hostname === 'localhost';
	const rateLimiter = bindings.LOGIN_RATE_LIMITER ?? (isLocal ? localLoginRateLimiter : null);

	if (!rateLimiter) {
		throw new ConfigurationError('LOGIN_RATE_LIMITER is required outside local development.');
	}

	return new AuthService({
		repository: new PostgresAuthRepository(database),
		config,
		rateLimiter
	});
}
