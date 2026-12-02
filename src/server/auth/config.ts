import { ConfigurationError } from './errors';
import type { AuthRuntimeBindings } from './types';

export const LOCAL_SITE_URL = 'http://localhost:4321';

export interface AuthConfig {
	siteOrigin: string;
	hashKey: string;
	sessionTtlMs: number;
	sessionIdleTtlMs: number;
	sessionTouchIntervalMs: number;
	maximumActiveSessions: number;
}

export const AUTH_DEFAULTS = {
	sessionTtlMs: 8 * 60 * 60 * 1000,
	sessionIdleTtlMs: 2 * 60 * 60 * 1000,
	sessionTouchIntervalMs: 5 * 60 * 1000,
	maximumActiveSessions: 10
} as const;

export function getAuthConfig(bindings: AuthRuntimeBindings): AuthConfig {
	if (!bindings.SITE_URL) {
		throw new ConfigurationError('SITE_URL is required for authentication origin checks.');
	}

	if (!bindings.AUTH_HASH_KEY || bindings.AUTH_HASH_KEY.length < 32) {
		throw new ConfigurationError('AUTH_HASH_KEY must contain at least 32 characters.');
	}

	let siteOrigin: string;

	try {
		siteOrigin = new URL(bindings.SITE_URL).origin;
	} catch {
		throw new ConfigurationError('SITE_URL must be an absolute URL.');
	}

	return {
		siteOrigin,
		hashKey: bindings.AUTH_HASH_KEY,
		...AUTH_DEFAULTS
	};
}
