import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEPLOYMENT_MODE } from '../config';
import { createFileWranglerConfig, createWranglerConfig } from '../src/config/remote';

export function syncRemoteConfig(): void {
	const path = fileURLToPath(new URL('../wrangler.jsonc', import.meta.url));
	const fileMode = DEPLOYMENT_MODE === 'FILE';
	const content = '// Generated from config.ts by pnpm config:sync. Do not edit directly.\n'
		+ JSON.stringify(fileMode ? createFileWranglerConfig() : createWranglerConfig(), null, '\t') + '\n';
	if (!existsSync(path) || readFileSync(path, 'utf8') !== content) {
		writeFileSync(path, content);
	}
	if (fileMode) {
		// A previous REMOTE build may redirect Wrangler to its generated server config.
		rmSync(fileURLToPath(new URL('../.wrangler/deploy/config.json', import.meta.url)), { force: true });
	}
}
