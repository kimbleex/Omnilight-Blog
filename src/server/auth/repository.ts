import { and, desc, eq, gt, isNull, notInArray, or, sql } from 'drizzle-orm';

import type { Database } from '../db/client';
import {
	auditLogs,
	authSessions,
	authTokens,
	authUsers
} from '../db/schema';
import { ConflictError, NotFoundError } from './errors';
import type { AuthenticatedRole } from './types';

export interface CredentialRecord {
	tokenId: string;
	tokenHash: string;
	tokenExpiresAt: Date | null;
	tokenRevokedAt: Date | null;
	userId: string;
	displayName: string;
	role: AuthenticatedRole;
	enabled: boolean;
	authVersion: number;
}

export interface SessionRecord extends CredentialRecord {
	sessionId: string;
	sessionHash: string;
	sessionAuthVersion: number;
	sessionExpiresAt: Date;
	lastUsedAt: Date;
	sessionRevokedAt: Date | null;
}

export interface NewCredential {
	id: string;
	name: string;
	tokenHash: string;
	tokenPrefix: string;
	expiresAt: Date | null;
}

export interface NewSession {
	userId: string;
	authTokenId: string;
	displayName: string;
	tokenHash: string;
	authVersion: number;
	expiresAt: Date;
	lastUsedAt: Date;
	userAgentHash: string | null;
	ipHash: string | null;
	maximumActiveSessions: number;
}

export interface ManagedToken {
	id: string;
	name: string;
	tokenPrefix: string;
	createdAt: Date;
	expiresAt: Date | null;
	lastUsedAt: Date | null;
	revokedAt: Date | null;
}

export interface ManagedUser {
	id: string;
	displayName: string;
	role: 't1';
	enabled: boolean;
	authVersion: number;
	createdAt: Date;
	updatedAt: Date;
	tokens: ManagedToken[];
}

export interface AuditEvent {
	actorUserId?: string | null;
	action: string;
	entityType?: string | null;
	entityId?: string | null;
	requestId?: string | null;
	ipHash?: string | null;
	metadata?: Record<string, unknown>;
}

export interface AuthRepository {
	findCredential(tokenId: string): Promise<CredentialRecord | null>;
	markCredentialUsed(tokenId: string, usedAt: Date): Promise<void>;
	createSession(input: NewSession): Promise<string | null>;
	findSession(sessionHash: string): Promise<SessionRecord | null>;
	touchSession(sessionId: string, usedAt: Date): Promise<void>;
	revokeSessionByHash(sessionHash: string, revokedAt: Date): Promise<void>;
	revokeAllSessions(userId: string, revokedAt: Date): Promise<void>;
	listT1Users(): Promise<ManagedUser[]>;
	createT1User(displayName: string, credential: NewCredential): Promise<ManagedUser>;
	updateT1User(
		userId: string,
		updates: { displayName?: string; enabled?: boolean },
		updatedAt: Date
	): Promise<ManagedUser>;
	createT1Credential(userId: string, credential: NewCredential): Promise<void>;
	deleteT1Credential(userId: string, tokenId: string): Promise<void>;
	findT0User(): Promise<{ id: string; displayName: string; authVersion: number } | null>;
	createT0User(displayName: string, credential: NewCredential): Promise<string>;
	rotateT0Credential(credential: NewCredential, rotatedAt: Date): Promise<string>;
	writeAudit(event: AuditEvent): Promise<void>;
}

const credentialSelection = {
	tokenId: authTokens.id,
	tokenHash: authTokens.tokenHash,
	tokenExpiresAt: authTokens.expiresAt,
	tokenRevokedAt: authTokens.revokedAt,
	userId: authUsers.id,
	displayName: authUsers.displayName,
	role: authUsers.role,
	enabled: authUsers.enabled,
	authVersion: authUsers.authVersion
};

export class PostgresAuthRepository implements AuthRepository {
	constructor(private readonly database: Database) {}

	async findCredential(tokenId: string): Promise<CredentialRecord | null> {
		const [record] = await this.database
			.select(credentialSelection)
			.from(authTokens)
			.innerJoin(authUsers, eq(authTokens.userId, authUsers.id))
			.where(eq(authTokens.id, tokenId))
			.limit(1);

		return record ?? null;
	}

	async markCredentialUsed(tokenId: string, usedAt: Date): Promise<void> {
		await this.database.update(authTokens).set({ lastUsedAt: usedAt }).where(eq(authTokens.id, tokenId));
	}

	async createSession(input: NewSession): Promise<string | null> {
		return this.database.transaction(async (transaction) => {
			const [activeCredential] = await transaction
				.select({ id: authTokens.id })
				.from(authTokens)
				.innerJoin(authUsers, eq(authTokens.userId, authUsers.id))
				.where(
					and(
						eq(authTokens.id, input.authTokenId),
						eq(authTokens.userId, input.userId),
						isNull(authTokens.revokedAt),
						or(isNull(authTokens.expiresAt), gt(authTokens.expiresAt, input.lastUsedAt)),
						eq(authUsers.enabled, true),
						eq(authUsers.authVersion, input.authVersion)
					)
				)
				.for('update')
				.limit(1);

			if (!activeCredential) {
				return null;
			}

			const [session] = await transaction
				.insert(authSessions)
				.values({
					userId: input.userId,
					authTokenId: input.authTokenId,
					displayName: input.displayName,
					tokenHash: input.tokenHash,
					authVersion: input.authVersion,
					expiresAt: input.expiresAt,
					lastUsedAt: input.lastUsedAt,
					userAgentHash: input.userAgentHash,
					ipHash: input.ipHash
				})
				.returning({ id: authSessions.id });

			const sessionsToKeep = transaction
				.select({ id: authSessions.id })
				.from(authSessions)
				.where(
					and(
						eq(authSessions.userId, input.userId),
						isNull(authSessions.revokedAt),
						gt(authSessions.expiresAt, input.lastUsedAt)
					)
				)
				.orderBy(desc(authSessions.createdAt), desc(authSessions.id))
				.limit(input.maximumActiveSessions);
			await transaction
				.update(authSessions)
				.set({ revokedAt: input.lastUsedAt })
				.where(
					and(
						eq(authSessions.userId, input.userId),
						isNull(authSessions.revokedAt),
						notInArray(authSessions.id, sessionsToKeep)
					)
				);

			if (!session) {
				return null;
			}

			return session.id;
		});
	}

	async findSession(sessionHash: string): Promise<SessionRecord | null> {
		const [record] = await this.database
			.select({
				...credentialSelection,
				displayName: authSessions.displayName,
				sessionId: authSessions.id,
				sessionHash: authSessions.tokenHash,
				sessionAuthVersion: authSessions.authVersion,
				sessionExpiresAt: authSessions.expiresAt,
				lastUsedAt: authSessions.lastUsedAt,
				sessionRevokedAt: authSessions.revokedAt
			})
			.from(authSessions)
			.innerJoin(authUsers, eq(authSessions.userId, authUsers.id))
			.innerJoin(authTokens, eq(authSessions.authTokenId, authTokens.id))
			.where(eq(authSessions.tokenHash, sessionHash))
			.limit(1);

		return record ?? null;
	}

	async touchSession(sessionId: string, usedAt: Date): Promise<void> {
		await this.database
			.update(authSessions)
			.set({ lastUsedAt: usedAt })
			.where(and(eq(authSessions.id, sessionId), isNull(authSessions.revokedAt)));
	}

	async revokeSessionByHash(sessionHash: string, revokedAt: Date): Promise<void> {
		await this.database
			.update(authSessions)
			.set({ revokedAt })
			.where(and(eq(authSessions.tokenHash, sessionHash), isNull(authSessions.revokedAt)));
	}

	async revokeAllSessions(userId: string, revokedAt: Date): Promise<void> {
		await this.database.transaction(async (transaction) => {
			await transaction
				.update(authUsers)
				.set({ authVersion: sql`${authUsers.authVersion} + 1` })
				.where(eq(authUsers.id, userId));
			await transaction
				.update(authSessions)
				.set({ revokedAt })
				.where(and(eq(authSessions.userId, userId), isNull(authSessions.revokedAt)));
		});
	}

	async listT1Users(): Promise<ManagedUser[]> {
		const users = await this.database
			.select()
			.from(authUsers)
			.where(eq(authUsers.role, 't1'))
			.orderBy(authUsers.createdAt);
		const tokens = await this.database
			.select({
				userId: authTokens.userId,
				id: authTokens.id,
				name: authTokens.name,
				tokenPrefix: authTokens.tokenPrefix,
				createdAt: authTokens.createdAt,
				expiresAt: authTokens.expiresAt,
				lastUsedAt: authTokens.lastUsedAt,
				revokedAt: authTokens.revokedAt
			})
			.from(authTokens)
			.innerJoin(authUsers, eq(authTokens.userId, authUsers.id))
			.where(eq(authUsers.role, 't1'))
			.orderBy(desc(authTokens.createdAt));

		return users.map((user) => ({
			...user,
			role: 't1' as const,
			tokens: tokens.filter((token) => token.userId === user.id).map(({ userId: _, ...token }) => token)
		}));
	}

	async createT1User(displayName: string, credential: NewCredential): Promise<ManagedUser> {
		try {
			return await this.database.transaction(async (transaction) => {
				const [user] = await transaction
					.insert(authUsers)
					.values({ displayName, role: 't1' })
					.returning();

				if (!user) {
					throw new Error('Failed to create an authentication user.');
				}

				const [token] = await transaction
					.insert(authTokens)
					.values({ ...credential, userId: user.id })
					.returning({
						id: authTokens.id,
						name: authTokens.name,
						tokenPrefix: authTokens.tokenPrefix,
						createdAt: authTokens.createdAt,
						expiresAt: authTokens.expiresAt,
						lastUsedAt: authTokens.lastUsedAt,
						revokedAt: authTokens.revokedAt
					});

				return { ...user, role: 't1' as const, tokens: token ? [token] : [] };
			});
		} catch (error) {
			if (isUniqueViolation(error)) {
				throw new ConflictError('An authentication user with this display name already exists.');
			}

			throw error;
		}
	}

	async updateT1User(
		userId: string,
		updates: { displayName?: string; enabled?: boolean },
		updatedAt: Date
	): Promise<ManagedUser> {
		try {
			await this.database.transaction(async (transaction) => {
				const values: {
					displayName?: string;
					enabled?: boolean;
					authVersion?: ReturnType<typeof sql>;
					updatedAt: Date;
				} = { updatedAt };

				if (updates.displayName !== undefined) {
					values.displayName = updates.displayName;
				}

				if (updates.enabled !== undefined) {
					values.enabled = updates.enabled;
					values.authVersion = sql`${authUsers.authVersion} + 1`;
				}

				const [user] = await transaction
					.update(authUsers)
					.set(values)
					.where(and(eq(authUsers.id, userId), eq(authUsers.role, 't1')))
					.returning({ id: authUsers.id });

				if (!user) {
					throw new NotFoundError('The T1 user was not found.');
				}

				if (updates.enabled !== undefined) {
					await transaction
						.update(authSessions)
						.set({ revokedAt: updatedAt })
						.where(and(eq(authSessions.userId, userId), isNull(authSessions.revokedAt)));
				}
			});
		} catch (error) {
			if (isUniqueViolation(error)) {
				throw new ConflictError('An authentication user with this display name already exists.');
			}

			throw error;
		}

		const user = (await this.listT1Users()).find((candidate) => candidate.id === userId);

		if (!user) {
			throw new NotFoundError('The T1 user was not found.');
		}

		return user;
	}

	async createT1Credential(userId: string, credential: NewCredential): Promise<void> {
		const [user] = await this.database
			.select({ id: authUsers.id })
			.from(authUsers)
			.where(and(eq(authUsers.id, userId), eq(authUsers.role, 't1')))
			.limit(1);

		if (!user) {
			throw new NotFoundError('The T1 user was not found.');
		}

		await this.database.insert(authTokens).values({ ...credential, userId });
	}

	async deleteT1Credential(userId: string, tokenId: string): Promise<void> {
		await this.database.transaction(async (transaction) => {
			const [token] = await transaction
				.select({ id: authTokens.id })
				.from(authTokens)
				.innerJoin(authUsers, eq(authTokens.userId, authUsers.id))
				.where(
					and(
						eq(authTokens.id, tokenId),
						eq(authTokens.userId, userId),
						eq(authUsers.role, 't1')
					)
				)
				.limit(1);

			if (!token) {
				throw new NotFoundError('The T1 login token was not found.');
			}

			await transaction
				.delete(authTokens)
				.where(and(eq(authTokens.id, tokenId), eq(authTokens.userId, userId)));
		});
	}

	async findT0User(): Promise<{ id: string; displayName: string; authVersion: number } | null> {
		const [user] = await this.database
			.select({
				id: authUsers.id,
				displayName: authUsers.displayName,
				authVersion: authUsers.authVersion
			})
			.from(authUsers)
			.where(eq(authUsers.role, 't0'))
			.limit(1);

		return user ?? null;
	}

	async createT0User(displayName: string, credential: NewCredential): Promise<string> {
		return this.database.transaction(async (transaction) => {
			const [user] = await transaction
				.insert(authUsers)
				.values({ displayName, role: 't0' })
				.returning({ id: authUsers.id });

			if (!user) {
				throw new Error('Failed to create the T0 user.');
			}

			await transaction.insert(authTokens).values({ ...credential, userId: user.id });
			return user.id;
		});
	}

	async rotateT0Credential(credential: NewCredential, rotatedAt: Date): Promise<string> {
		return this.database.transaction(async (transaction) => {
			const [user] = await transaction
				.update(authUsers)
				.set({ authVersion: sql`${authUsers.authVersion} + 1` })
				.where(eq(authUsers.role, 't0'))
				.returning({ id: authUsers.id });

			if (!user) {
				throw new NotFoundError('The T0 user has not been initialized.');
			}

			await transaction
				.update(authTokens)
				.set({ revokedAt: rotatedAt })
				.where(and(eq(authTokens.userId, user.id), isNull(authTokens.revokedAt)));
			await transaction
				.update(authSessions)
				.set({ revokedAt: rotatedAt })
				.where(and(eq(authSessions.userId, user.id), isNull(authSessions.revokedAt)));
			await transaction.insert(authTokens).values({ ...credential, userId: user.id });

			return user.id;
		});
	}

	async writeAudit(event: AuditEvent): Promise<void> {
		await this.database.insert(auditLogs).values({
			actorUserId: event.actorUserId,
			action: event.action,
			entityType: event.entityType,
			entityId: event.entityId,
			requestId: event.requestId,
			ipHash: event.ipHash,
			metadata: event.metadata ?? {}
		});
	}
}

function isUniqueViolation(error: unknown): boolean {
	return (
		typeof error === 'object' &&
		error !== null &&
		'code' in error &&
		(error as { code?: string }).code === '23505'
	);
}
