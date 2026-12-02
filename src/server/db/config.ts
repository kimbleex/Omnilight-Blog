import { REMOTE_CONFIG } from '../../../config';
import type { RemoteConfig } from '../../config/types';

export interface DatabaseEnvironment {
	DATABASE_PASSWORD?: string;
	HYPERDRIVE?: { connectionString: string };
}

export function directDatabaseUrl(
	bindings: DatabaseEnvironment,
	config: RemoteConfig['database'] = REMOTE_CONFIG.database
): string {
	const { host, port, user, sslMode } = config.direct;
	if (!host.trim() || !user.trim() || !config.name.trim() || !bindings.DATABASE_PASSWORD) {
		throw new Error('Configure REMOTE_CONFIG.database.direct and DATABASE_PASSWORD.');
	}
	if (!Number.isInteger(port) || port < 1 || port > 65535) {
		throw new Error('REMOTE_CONFIG.database.direct.port must be between 1 and 65535.');
	}
	const url = new URL('postgresql://localhost');
	url.hostname = host.trim();
	url.port = String(port);
	url.username = encodeURIComponent(user);
	url.password = encodeURIComponent(bindings.DATABASE_PASSWORD);
	url.pathname = `/${encodeURIComponent(config.name)}`;
	url.searchParams.set('sslmode', sslMode);
	return url.toString();
}

export function adminDatabaseUrl(
	bindings: DatabaseEnvironment,
	config: RemoteConfig['database'] = REMOTE_CONFIG.database
): string {
	return directDatabaseUrl(bindings, { ...config, name: config.adminDatabase });
}

export function runtimeDatabaseUrl(
	bindings: DatabaseEnvironment,
	config: RemoteConfig['database'] = REMOTE_CONFIG.database
): string {
	if (config.hyperdrive.enabled) {
		const connectionString = bindings.HYPERDRIVE?.connectionString.trim();
		if (!connectionString) throw new Error('Hyperdrive is enabled but the HYPERDRIVE binding is missing.');
		return connectionString;
	}
	return directDatabaseUrl(bindings, config);
}
