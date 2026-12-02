import { z } from 'zod';

const displayName = z.string().trim().min(1).max(80);
const tokenName = z.string().trim().min(1).max(80);
const expiresInDays = z.number().int().min(1).max(365).nullable().default(90);

export const loginRequestSchema = z.object({
	token: z.string().min(1).max(128),
	displayName: displayName.optional()
});

export const createT1UserRequestSchema = z.object({
	displayName,
	tokenName: tokenName.default('Primary'),
	expiresInDays
});

export const updateT1UserRequestSchema = z
	.object({
		displayName: displayName.optional(),
		enabled: z.boolean().optional()
	})
	.refine((value) => value.displayName !== undefined || value.enabled !== undefined, {
		message: 'At least one field must be supplied.'
	});

export const createLoginTokenRequestSchema = z.object({
	name: tokenName,
	expiresInDays
});

export type LoginRequest = z.infer<typeof loginRequestSchema>;
export type CreateT1UserRequest = z.infer<typeof createT1UserRequestSchema>;
export type UpdateT1UserRequest = z.infer<typeof updateT1UserRequestSchema>;
export type CreateLoginTokenRequest = z.infer<typeof createLoginTokenRequestSchema>;
