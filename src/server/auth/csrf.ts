import { CsrfError } from './errors';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function assertSafeRequestOrigin(request: Request): void {
	if (SAFE_METHODS.has(request.method.toUpperCase())) {
		return;
	}

	const origin = request.headers.get('origin');
	const fetchSite = request.headers.get('sec-fetch-site');
	const requestOrigin = new URL(request.url).origin;

	if (!origin || origin !== requestOrigin) {
		throw new CsrfError();
	}

	if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
		throw new CsrfError();
	}
}
