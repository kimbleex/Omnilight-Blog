import type { AuthConfig } from './config';
import {
	constantTimeEqual,
	fingerprint,
	generateLoginToken,
	generateSessionToken,
	isSessionToken,
	parseLoginTokenId,
	sha256Hex
} from './crypto';
import { DisplayNameRequiredError, ForbiddenError, InvalidCredentialsError, RateLimitError } from './errors';
import type {
	AuthRepository,
	ManagedUser,
	NewCredential,
	SessionRecord
} from './repository';
import type {
	AuthSession,
	RateLimitBinding,
	RequestMetadata
} from './types';

const NIL_UUID = '00000000-0000-0000-0000-000000000000';
const DUMMY_HASH = '0'.repeat(64);

export interface LoginResult {
	session: AuthSession;
	sessionToken: string;
}

export interface IssuedCredential {
	id: string;
	token: string;
	tokenPrefix: string;
	expiresAt: Date | null;
}

export interface CreatedT1User {
	user: ManagedUser;
	credential: IssuedCredential;
}

interface AuthServiceDependencies {
	repository: AuthRepository;
	config: AuthConfig;
	rateLimiter: RateLimitBinding;
	now?: () => Date;
}

export class AuthService {
	private readonly repository: AuthRepository;
	private readonly config: AuthConfig;
	private readonly rateLimiter: RateLimitBinding;
	private readonly now: () => Date;

	constructor(dependencies: AuthServiceDependencies) {
		this.repository = dependencies.repository;
		this.config = dependencies.config;
		this.rateLimiter = dependencies.rateLimiter;
		this.now = dependencies.now ?? (() => new Date());
	}

	async login(rawToken: string, metadata: RequestMetadata, requestedDisplayName?: string): Promise<LoginResult> {
		const now = this.now();
		const suppliedHash = await sha256Hex(rawToken);
		const ipHash = await this.fingerprintOrUnknown('ip', metadata.ipAddress);
		const rateLimit = await this.rateLimiter.limit({ key: suppliedHash });

		if (!rateLimit.success) {
			throw new RateLimitError();
		}

		const parsedTokenId = parseLoginTokenId(rawToken);
		const credential = await this.repository.findCredential(parsedTokenId ?? NIL_UUID);
		const hashMatches = constantTimeEqual(suppliedHash, credential?.tokenHash ?? DUMMY_HASH);

		if (!credential || !hashMatches || !isActiveCredential(credential, now)) {
			await this.repository.writeAudit({
				action: 'auth.login_failed',
				requestId: metadata.requestId,
				ipHash,
				metadata: { outcome: 'denied' }
			});
			throw new InvalidCredentialsError();
		}

		const displayName = credential.role === 't1'
			? requestedDisplayName?.trim()
			: credential.displayName;
		if (!displayName) throw new DisplayNameRequiredError();

		const sessionToken = generateSessionToken();
		const sessionHash = await sha256Hex(sessionToken);
		const expiresAt = new Date(now.getTime() + this.config.sessionTtlMs);
		const userAgentHash = await fingerprint(
			this.config.hashKey,
			'user-agent',
			metadata.userAgent
		);
		const sessionId = await this.repository.createSession({
			userId: credential.userId,
			authTokenId: credential.tokenId,
			displayName,
			tokenHash: sessionHash,
			authVersion: credential.authVersion,
			expiresAt,
			lastUsedAt: now,
			userAgentHash,
			ipHash,
			maximumActiveSessions: this.config.maximumActiveSessions
		});

		if (!sessionId) {
			await this.repository.writeAudit({
				action: 'auth.login_failed',
				requestId: metadata.requestId,
				ipHash,
				metadata: { outcome: 'credential_changed' }
			});
			throw new InvalidCredentialsError();
		}

		await this.repository.markCredentialUsed(credential.tokenId, now);
		await this.repository.writeAudit({
			actorUserId: credential.userId,
			action: 'auth.login_succeeded',
			entityType: 'auth_session',
			entityId: sessionId,
			requestId: metadata.requestId,
			ipHash,
			metadata: { role: credential.role }
		});

		return {
			sessionToken,
			session: {
				sessionId,
				authTokenId: credential.tokenId,
				userId: credential.userId,
				displayName,
				role: credential.role,
				authVersion: credential.authVersion,
				expiresAt
			}
		};
	}

	async authenticateSession(rawToken: string | undefined): Promise<AuthSession | null> {
		if (!rawToken || !isSessionToken(rawToken)) {
			return null;
		}

		const now = this.now();
		const sessionHash = await sha256Hex(rawToken);
		const record = await this.repository.findSession(sessionHash);

		if (
			!record ||
			!constantTimeEqual(sessionHash, record.sessionHash) ||
			!isActiveSession(record, now, this.config.sessionIdleTtlMs)
		) {
			if (record && !record.sessionRevokedAt) {
				await this.repository.revokeSessionByHash(sessionHash, now);
			}

			return null;
		}

		if (now.getTime() - record.lastUsedAt.getTime() >= this.config.sessionTouchIntervalMs) {
			await this.repository.touchSession(record.sessionId, now);
		}

		return {
			sessionId: record.sessionId,
			authTokenId: record.tokenId,
			userId: record.userId,
			displayName: record.displayName,
			role: record.role,
			authVersion: record.authVersion,
			expiresAt: record.sessionExpiresAt
		};
	}

	async logout(
		rawSessionToken: string | undefined,
		session: AuthSession | null,
		metadata: RequestMetadata
	): Promise<void> {
		if (!rawSessionToken || !isSessionToken(rawSessionToken)) {
			return;
		}

		const now = this.now();
		await this.repository.revokeSessionByHash(await sha256Hex(rawSessionToken), now);

		if (session) {
			await this.repository.writeAudit({
				actorUserId: session.userId,
				action: 'auth.logout',
				entityType: 'auth_session',
				entityId: session.sessionId,
				requestId: metadata.requestId,
				ipHash: await this.fingerprintOrUnknown('ip', metadata.ipAddress)
			});
		}
	}

	async logoutAll(session: AuthSession, metadata: RequestMetadata): Promise<void> {
		const now = this.now();
		await this.repository.revokeAllSessions(session.userId, now);
		await this.repository.writeAudit({
			actorUserId: session.userId,
			action: 'auth.logout_all',
			entityType: 'auth_user',
			entityId: session.userId,
			requestId: metadata.requestId,
			ipHash: await this.fingerprintOrUnknown('ip', metadata.ipAddress)
		});
	}

	listT1Users(): Promise<ManagedUser[]> {
		return this.repository.listT1Users();
	}

	async createT1User(
		displayName: string,
		tokenName: string,
		expiresInDays: number | null,
		actor: AuthSession,
		metadata: RequestMetadata
	): Promise<CreatedT1User> {
		assertT0(actor);
		const generated = await generateLoginToken();
		const credential = toNewCredential(generated, tokenName, expiresInDays, this.now());
		const user = await this.repository.createT1User(displayName, credential);

		await this.repository.writeAudit({
			actorUserId: actor.userId,
			action: 'auth.t1_user_created',
			entityType: 'auth_user',
			entityId: user.id,
			requestId: metadata.requestId,
			ipHash: await this.fingerprintOrUnknown('ip', metadata.ipAddress)
		});

		return { user, credential: issuedCredential(generated, credential.expiresAt) };
	}

	async updateT1User(
		userId: string,
		updates: { displayName?: string; enabled?: boolean },
		actor: AuthSession,
		metadata: RequestMetadata
	): Promise<ManagedUser> {
		assertT0(actor);
		const user = await this.repository.updateT1User(userId, updates, this.now());
		await this.repository.writeAudit({
			actorUserId: actor.userId,
			action: 'auth.t1_user_updated',
			entityType: 'auth_user',
			entityId: userId,
			requestId: metadata.requestId,
			ipHash: await this.fingerprintOrUnknown('ip', metadata.ipAddress),
			metadata: {
				displayNameChanged: updates.displayName !== undefined,
				enabledChanged: updates.enabled !== undefined
			}
		});

		return user;
	}

	async issueT1Credential(
		userId: string,
		name: string,
		expiresInDays: number | null,
		actor: AuthSession,
		metadata: RequestMetadata
	): Promise<IssuedCredential> {
		assertT0(actor);
		const generated = await generateLoginToken();
		const credential = toNewCredential(generated, name, expiresInDays, this.now());
		await this.repository.createT1Credential(userId, credential);
		await this.repository.writeAudit({
			actorUserId: actor.userId,
			action: 'auth.t1_token_created',
			entityType: 'auth_user',
			entityId: userId,
			requestId: metadata.requestId,
			ipHash: await this.fingerprintOrUnknown('ip', metadata.ipAddress),
			metadata: { tokenId: generated.id, expiresAt: credential.expiresAt?.toISOString() ?? null }
		});

		return issuedCredential(generated, credential.expiresAt);
	}

	async deleteT1Credential(
		userId: string,
		tokenId: string,
		actor: AuthSession,
		metadata: RequestMetadata
	): Promise<void> {
		assertT0(actor);
		await this.repository.deleteT1Credential(userId, tokenId);
		await this.repository.writeAudit({
			actorUserId: actor.userId,
			action: 'auth.t1_token_deleted',
			entityType: 'auth_user',
			entityId: userId,
			requestId: metadata.requestId,
			ipHash: await this.fingerprintOrUnknown('ip', metadata.ipAddress),
			metadata: { tokenId }
		});
	}

	async bootstrapT0(displayName: string, rotate: boolean): Promise<IssuedCredential> {
		const existing = await this.repository.findT0User();
		const generated = await generateLoginToken();
		const credential = toNewCredential(generated, 'Root', null, this.now());

		if (existing && !rotate) {
			throw new Error('T0 is already initialized. Pass --rotate to replace its login token.');
		}

		const userId = existing
			? await this.repository.rotateT0Credential(credential, this.now())
			: await this.repository.createT0User(displayName, credential);

		await this.repository.writeAudit({
			actorUserId: userId,
			action: existing ? 'auth.t0_token_rotated' : 'auth.t0_initialized',
			entityType: 'auth_user',
			entityId: userId
		});

		return issuedCredential(generated, null);
	}

	private async fingerprintOrUnknown(kind: 'ip' | 'user-agent', value?: string): Promise<string> {
		const result = await fingerprint(this.config.hashKey, kind, value ?? 'unknown');

		if (!result) {
			throw new Error('Failed to create an authentication fingerprint.');
		}

		return result;
	}
}

function isActiveCredential(
	record: Pick<SessionRecord, 'enabled' | 'tokenRevokedAt' | 'tokenExpiresAt'>,
	now: Date
): boolean {
	return (
		record.enabled &&
		!record.tokenRevokedAt &&
		(!record.tokenExpiresAt || record.tokenExpiresAt.getTime() > now.getTime())
	);
}

function isActiveSession(record: SessionRecord, now: Date, idleTtlMs: number): boolean {
	return (
		isActiveCredential(record, now) &&
		!record.sessionRevokedAt &&
		record.sessionExpiresAt.getTime() > now.getTime() &&
		record.lastUsedAt.getTime() + idleTtlMs > now.getTime() &&
		record.sessionAuthVersion === record.authVersion
	);
}

function toNewCredential(
	generated: Awaited<ReturnType<typeof generateLoginToken>>,
	name: string,
	expiresInDays: number | null,
	now: Date
): NewCredential {
	return {
		id: generated.id,
		name,
		tokenHash: generated.tokenHash,
		tokenPrefix: generated.tokenPrefix,
		expiresAt: expiresInDays === null ? null : new Date(now.getTime() + expiresInDays * 86_400_000)
	};
}

function issuedCredential(
	generated: Awaited<ReturnType<typeof generateLoginToken>>,
	expiresAt: Date | null
): IssuedCredential {
	return {
		id: generated.id,
		token: generated.rawToken,
		tokenPrefix: generated.tokenPrefix,
		expiresAt
	};
}

function assertT0(actor: AuthSession): void {
	if (actor.role !== 't0') {
		throw new ForbiddenError();
	}
}
