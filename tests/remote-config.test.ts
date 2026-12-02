import { describe, expect, it } from 'vitest';
import { REMOTE_CONFIG } from '../config';
import { createFileWranglerConfig, createWranglerConfig, remoteEnvironment } from '../src/config/remote';

describe('remote configuration', () => {
	it('deploys FILE without requiring remote services or a server entry point', () => {
		const config = structuredClone(REMOTE_CONFIG);
		config.database.hyperdrive = { enabled: true, id: '' };
		config.cloudflare.workerName = 'static-blog';
		const worker = createFileWranglerConfig(config);
		expect(worker.name).toBe('static-blog');
		expect(worker.assets).toEqual({ directory: './dist' });
		for (const key of ['main', 'vars', 'r2_buckets', 'hyperdrive', 'vectorize', 'ratelimits']) {
			expect(worker).not.toHaveProperty(key);
		}
	});

	it('uses the same settings for scripts and Worker variables', () => {
		const config = structuredClone(REMOTE_CONFIG);
		config.r2.bucketName = 'test-media';
		config.r2.s3Api = 'https://test.r2.cloudflarestorage.com';
		config.r2.publicDomain = 'https://media.example.com';
		config.agent_assistant.embedding.model = 'test-embedding';
		config.agent_assistant.chat.model = 'test-chat';
		const environment = remoteEnvironment(config, 'https://example.com');
		const worker = createWranglerConfig(config, 'https://example.com');
		expect(worker.vars).toEqual(environment);
		expect(environment).toMatchObject({
			SITE_URL: 'https://example.com',
			R2_BUCKET_NAME: 'test-media',
			R2_S3_API: 'https://test.r2.cloudflarestorage.com',
			R2_DOMAIN: 'https://media.example.com',
			EMBEDDING_MODEL_NAME: 'test-embedding',
			EMBEDDING_DIMENSIONS: '768',
			CHAT_LLM_MODEL_NAME: 'test-chat'
		});
		expect(worker.r2_buckets).toEqual([{ binding: 'MEDIA_BUCKET', bucket_name: 'test-media' }]);
	});

	it('updates Cloudflare resources and supports direct PostgreSQL without Hyperdrive', () => {
		const config = structuredClone(REMOTE_CONFIG);
		config.cloudflare.workerName = 'test-blog';
		config.database.hyperdrive.enabled = false;
		config.agent_assistant.vectorize.indexName = 'test-index';
		config.agent_assistant.vectorize.remote = false;
		config.agent_assistant.rateLimit = { namespaceId: '123', limit: 7, period: 10 };
		const worker = createWranglerConfig(config);
		expect(worker.name).toBe('test-blog');
		expect(worker).not.toHaveProperty('hyperdrive');
		expect(worker.vectorize).toEqual([{ binding: 'RAG_INDEX', index_name: 'test-index', remote: false }]);
		expect(worker.ratelimits[1]).toEqual({
			name: 'CHAT_RATE_LIMITER', namespace_id: '123', simple: { limit: 7, period: 10 }
		});
		config.database.hyperdrive.enabled = true;
		config.database.hyperdrive.id = 'test-hyperdrive';
		expect(createWranglerConfig(config).hyperdrive).toEqual([
			{ binding: 'HYPERDRIVE', id: 'test-hyperdrive' }
		]);
	});

	it('does not include credentials in generated Worker variables', () => {
		const vars = createWranglerConfig().vars;
		for (const name of [
			'DATABASE_URL', 'DATABASE_PASSWORD', 'DATABASE_ADMIN_URL', 'AUTH_HASH_KEY',
			'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'EMBEDDING_API_KEY', 'CHAT_LLM_API_KEY'
		]) {
			expect(vars).not.toHaveProperty(name);
		}
	});

	it('omits AI variables, Vectorize and chat rate limiting when the assistant is disabled', () => {
		const config = structuredClone(REMOTE_CONFIG);
		config.agent_assistant.enabled = false;
		const worker = createWranglerConfig(config);
		expect(worker).not.toHaveProperty('vectorize');
		expect(worker.ratelimits.map((limit) => limit.name)).toEqual(['LOGIN_RATE_LIMITER']);
		expect(Object.keys(worker.vars).some((key) => /^(EMBEDDING|CHAT_LLM)_/u.test(key))).toBe(false);
		expect(worker.r2_buckets).toHaveLength(1);
	});

	it('rejects enabled Hyperdrive with an empty ID', () => {
		const config = structuredClone(REMOTE_CONFIG);
		config.database.hyperdrive = { enabled: true, id: ' ' };
		expect(() => createWranglerConfig(config)).toThrow('hyperdrive.id');
	});
});
