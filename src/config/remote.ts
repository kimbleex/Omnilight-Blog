import { REMOTE_CONFIG, SITE_URL } from '../../config';
import type { RemoteConfig } from './types';

export function remoteEnvironment(config: RemoteConfig = REMOTE_CONFIG, siteUrl = SITE_URL) {
	return {
		SITE_URL: siteUrl,
		R2_BUCKET_NAME: config.r2.bucketName,
		R2_S3_API: config.r2.s3Api,
		R2_DOMAIN: config.r2.publicDomain,
		...(config.agent_assistant.enabled ? {
			EMBEDDING_API_URL: config.agent_assistant.embedding.apiUrl,
			EMBEDDING_MODEL_NAME: config.agent_assistant.embedding.model,
			EMBEDDING_DIMENSIONS: String(config.agent_assistant.embedding.dimensions),
			CHAT_LLM_API_URL: config.agent_assistant.chat.apiUrl,
			CHAT_LLM_MODEL_NAME: config.agent_assistant.chat.model
		} : {})
	};
}

export function createWranglerConfig(config: RemoteConfig = REMOTE_CONFIG, siteUrl = SITE_URL) {
	if (config.database.hyperdrive.enabled && !config.database.hyperdrive.id.trim()) {
		throw new Error('REMOTE_CONFIG.database.hyperdrive.id is required when Hyperdrive is enabled.');
	}
	return {
		$schema: './node_modules/wrangler/config-schema.json',
		compatibility_date: '2026-08-26',
		compatibility_flags: ['global_fetch_strictly_public', 'nodejs_compat'],
		name: config.cloudflare.workerName,
		...(config.cloudflare.accountId ? { account_id: config.cloudflare.accountId } : {}),
		main: '@astrojs/cloudflare/entrypoints/server',
		assets: { directory: './dist', binding: 'ASSETS' },
		vars: remoteEnvironment(config, siteUrl),
		r2_buckets: [{ binding: 'MEDIA_BUCKET', bucket_name: config.r2.bucketName }],
		...(config.database.hyperdrive.enabled
			? { hyperdrive: [{ binding: 'HYPERDRIVE', id: config.database.hyperdrive.id }] }
			: {}),
		...(config.agent_assistant.enabled ? { vectorize: [{
			binding: 'RAG_INDEX',
			index_name: config.agent_assistant.vectorize.indexName,
			remote: config.agent_assistant.vectorize.remote
		}] } : {}),
		ratelimits: [
			{ name: 'LOGIN_RATE_LIMITER', ...rateLimit(config.cloudflare.loginRateLimit) },
			...(config.agent_assistant.enabled
				? [{ name: 'CHAT_RATE_LIMITER', ...rateLimit(config.agent_assistant.rateLimit) }]
				: [])
		],
		observability: { enabled: true }
	};
}

export function createFileWranglerConfig(config: RemoteConfig = REMOTE_CONFIG) {
	return {
		$schema: './node_modules/wrangler/config-schema.json',
		compatibility_date: '2026-08-26',
		name: config.cloudflare.workerName,
		...(config.cloudflare.accountId ? { account_id: config.cloudflare.accountId } : {}),
		assets: { directory: './dist' }
	};
}

function rateLimit(config: RemoteConfig['cloudflare']['loginRateLimit']) {
	return {
		namespace_id: config.namespaceId,
		simple: { limit: config.limit, period: config.period }
	};
}
