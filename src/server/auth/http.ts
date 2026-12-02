import type { APIContext } from 'astro';
import { z } from 'zod';

import { AuthError, UnsupportedMediaTypeError, ValidationError } from './errors';
import { requireCapability } from './permissions';
import type { AuthSession, Capability, RequestMetadata } from './types';

const MAX_JSON_BODY_BYTES = 4_096;

export async function parseJsonBody<T>(
	request: Request,
	schema: z.ZodType<T>,
	options: { maxBytes?: number } = {}
): Promise<T> {
	const maximumBytes = options.maxBytes ?? MAX_JSON_BODY_BYTES;
	const contentType = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();

	if (contentType !== 'application/json') {
		throw new UnsupportedMediaTypeError();
	}

	const contentLength = Number(request.headers.get('content-length') ?? 0);

	if (Number.isFinite(contentLength) && contentLength > maximumBytes) {
		throw new ValidationError('The request body is too large.');
	}

	const body = await request.text();

	if (new TextEncoder().encode(body).byteLength > maximumBytes) {
		throw new ValidationError('The request body is too large.');
	}

	let parsedJson: unknown;

	try {
		parsedJson = JSON.parse(body);
	} catch {
		throw new ValidationError('The request body must contain valid JSON.');
	}

	const parsed = schema.safeParse(parsedJson);

	if (!parsed.success) {
		throw new ValidationError(parsed.error.issues[0]?.message);
	}

	return parsed.data;
}

export function requestMetadata(context: APIContext): RequestMetadata {
	return {
		ipAddress: context.request.headers.get('cf-connecting-ip') ?? undefined,
		userAgent: context.request.headers.get('user-agent') ?? undefined,
		requestId:
			context.request.headers.get('cf-ray') ??
			context.request.headers.get('x-request-id') ??
			crypto.randomUUID()
	};
}

export function requireApiSession(context: APIContext, capability: Capability): AuthSession {
	requireCapability(context.locals.auth, capability);
	return context.locals.auth.session as AuthSession;
}

export function parseUuidParam(value: string | undefined, label: string): string {
	const parsed = z.uuid().safeParse(value);

	if (!parsed.success) {
		throw new ValidationError(`${label} must be a valid UUID.`);
	}

	return parsed.data;
}

export function jsonResponse(data: unknown, init: ResponseInit = {}): Response {
	const headers = new Headers(init.headers);
	headers.set('content-type', 'application/json; charset=utf-8');
	headers.set('cache-control', 'no-store');
	headers.set('vary', appendVary(headers.get('vary'), 'Cookie'));

	return new Response(JSON.stringify(data), { ...init, headers });
}

export function problemResponse(error: unknown, request?: Request): Response {
	if (!(error instanceof AuthError)) {
		console.error('Unhandled API error', error);
	}

	const authError =
		error instanceof AuthError
			? error
			: new AuthError('An unexpected server error occurred.', 500, 'internal_error', 'Error');
	const headers = new Headers({
		'content-type': 'application/problem+json; charset=utf-8',
		'cache-control': 'no-store',
		vary: 'Cookie'
	});

	if (authError.status === 429) {
		headers.set('retry-after', '60');
	}

	return new Response(
		JSON.stringify({
			type: `https://omnilight.dev/problems/${authError.code}`,
			title: authError.title,
			status: authError.status,
			detail: authError.message,
			instance: request ? new URL(request.url).pathname : undefined,
			code: authError.code
		}),
		{ status: authError.status, headers }
	);
}

export async function handleApi(operation: () => Promise<Response>, request: Request): Promise<Response> {
	try {
		return await operation();
	} catch (error) {
		return problemResponse(error, request);
	}
}

function appendVary(current: string | null, value: string): string {
	const values = new Set(
		(current ?? '')
			.split(',')
			.map((item) => item.trim())
			.filter(Boolean)
	);
	values.add(value);
	return [...values].join(', ');
}
