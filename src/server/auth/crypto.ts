const encoder = new TextEncoder();
const LOGIN_TOKEN_PATTERN = /^omni_([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/i;
const LOGIN_TOKEN_BYTES = 32;
const SESSION_TOKEN_BYTES = 32;

function bytesToHex(bytes: Uint8Array): string {
	return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function bytesToBase64Url(bytes: Uint8Array): string {
	let binary = '';

	for (const byte of bytes) {
		binary += String.fromCharCode(byte);
	}

	return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

function randomBytes(length: number): Uint8Array {
	return crypto.getRandomValues(new Uint8Array(length));
}

export async function sha256Hex(value: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
	return bytesToHex(new Uint8Array(digest));
}

export async function hmacSha256Hex(key: string, value: string): Promise<string> {
	const cryptoKey = await crypto.subtle.importKey(
		'raw',
		encoder.encode(key),
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign']
	);
	const signature = await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(value));
	return bytesToHex(new Uint8Array(signature));
}

export function constantTimeEqual(left: string, right: string): boolean {
	const maximumLength = Math.max(left.length, right.length);
	let difference = left.length ^ right.length;

	for (let index = 0; index < maximumLength; index += 1) {
		difference |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0);
	}

	return difference === 0;
}

export interface GeneratedLoginToken {
	id: string;
	rawToken: string;
	tokenHash: string;
	tokenPrefix: string;
}

export async function generateLoginToken(): Promise<GeneratedLoginToken> {
	const id = crypto.randomUUID();
	const secret = bytesToBase64Url(randomBytes(LOGIN_TOKEN_BYTES));
	const rawToken = `omni_${id}.${secret}`;

	return {
		id,
		rawToken,
		tokenHash: await sha256Hex(rawToken),
		tokenPrefix: `omni_${id.slice(0, 8)}`
	};
}

export function parseLoginTokenId(rawToken: string): string | null {
	return LOGIN_TOKEN_PATTERN.exec(rawToken)?.[1]?.toLowerCase() ?? null;
}

export function generateSessionToken(): string {
	return bytesToBase64Url(randomBytes(SESSION_TOKEN_BYTES));
}

export function isSessionToken(value: string): boolean {
	return /^[A-Za-z0-9_-]{43}$/u.test(value);
}

export async function fingerprint(
	key: string,
	kind: 'ip' | 'user-agent',
	value?: string
): Promise<string | null> {
	if (!value) {
		return null;
	}

	return hmacSha256Hex(key, `${kind}\0${value}`);
}
