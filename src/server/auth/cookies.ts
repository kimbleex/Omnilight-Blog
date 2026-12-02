import type { AstroCookies } from 'astro';

export const SESSION_COOKIE_NAME = '__Host-omnilight_session';

export function setSessionCookie(cookies: AstroCookies, token: string, expiresAt: Date): void {
	cookies.set(SESSION_COOKIE_NAME, token, {
		httpOnly: true,
		secure: true,
		sameSite: 'strict',
		path: '/',
		expires: expiresAt
	});
}

export function clearSessionCookie(cookies: AstroCookies): void {
	cookies.delete(SESSION_COOKIE_NAME, {
		httpOnly: true,
		secure: true,
		sameSite: 'strict',
		path: '/'
	});
}
