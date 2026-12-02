import type { DatabaseBindings } from '../db/client';

export type AuthenticatedRole = 't0' | 't1';
export type AuthRole = AuthenticatedRole | 't2';

export type Capability =
	| 'ai:use'
	| 'posts:read-published'
	| 'drafts:read'
	| 'posts:write'
	| 'site:manage'
	| 'assets:write'
	| 'credentials:manage'
	| 'audit:read';

export interface AuthPrincipal {
	userId: string;
	displayName: string;
	role: AuthenticatedRole;
	authVersion: number;
}

export interface AuthSession extends AuthPrincipal {
	sessionId: string;
	authTokenId: string;
	expiresAt: Date;
}

export interface RequestAuth {
	role: AuthRole;
	session: AuthSession | null;
}

export interface RateLimitBinding {
	limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface AuthRuntimeBindings extends DatabaseBindings {
	MEDIA_BUCKET?: R2Bucket;
	SITE_URL?: string;
	AUTH_HASH_KEY?: string;
	LOGIN_RATE_LIMITER?: RateLimitBinding;
}

export interface RequestMetadata {
	ipAddress?: string;
	userAgent?: string;
	requestId?: string;
}
