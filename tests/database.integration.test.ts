import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabaseConnection, type DatabaseConnection } from '../src/server/db/client';
import { posts } from '../src/server/db/schema';
import { DATABASE_NAME, loadLocalEnvironment, localDatabaseUrl } from '../src/server/db/scripts/config';

const expectedColumns = {
	assets: [
		'id',
		'object_key',
		'original_name',
		'mime_type',
		'byte_size',
		'width',
		'height',
		'content_hash',
		'created_at',
		'deleted_at'
	],
	audit_logs: [
		'id',
		'action',
		'entity_type',
		'entity_id',
		'request_id',
		'ip_hash',
		'metadata',
		'created_at',
		'actor_user_id'
	],
	auth_sessions: [
		'id',
		'user_id',
		'auth_token_id',
		'token_hash',
		'auth_version',
		'created_at',
		'expires_at',
		'last_used_at',
		'revoked_at',
		'user_agent_hash',
		'ip_hash',
		'display_name'
	],
	auth_tokens: [
		'id',
		'user_id',
		'name',
		'token_hash',
		'token_prefix',
		'created_at',
		'expires_at',
		'last_used_at',
		'revoked_at'
	],
	auth_users: [
		'id',
		'display_name',
		'role',
		'enabled',
		'auth_version',
		'created_at',
		'updated_at'
	],
	categories: ['id', 'name', 'slug', 'description', 'created_at', 'updated_at'],
	content_chunks: [
		'id',
		'post_id',
		'post_version',
		'chunk_index',
		'heading',
		'anchor',
		'content',
		'token_count',
		'content_hash',
		'vector_id',
		'embedding_model',
		'indexed_at',
		'created_at',
		'heading_path',
		'block_start',
		'block_end',
		'source_start_line',
		'source_end_line',
		'part_index',
		'part_count'
	],
	friend_links: [
		'id',
		'title',
		'url',
		'avatar_url',
		'avatar_asset_id',
		'description',
		'tags',
		'sort_order',
		'enabled',
		'created_at',
		'updated_at'
	],
	omnilight_schema_migrations: ['name', 'checksum', 'applied_at'],
	post_assets: ['post_id', 'asset_id', 'created_at'],
	post_publication_tags: ['post_id', 'tag_id', 'created_at'],
	post_publications: [
		'post_id',
		'post_version',
		'slug',
		'title',
		'excerpt',
		'category_id',
		'content_md',
		'content_html',
		'toc',
		'published_at',
		'updated_at'
	],
	post_revisions: ['id', 'post_id', 'version', 'title', 'excerpt', 'content_md', 'created_at'],
	post_tags: ['post_id', 'tag_id', 'created_at'],
	posts: [
		'id',
		'slug',
		'title',
		'excerpt',
		'cover_asset_id',
		'category_id',
		'status',
		'content_md',
		'content_html',
		'toc',
		'content_version',
		'indexed_version',
		'indexing_status',
		'published_at',
		'created_at',
		'updated_at',
		'deleted_at'
	],
	site_configs: [
		'config_key',
		'title',
		'avatar',
		'avatar_alt',
		'admin_title',
		'admin_name',
		'created_at',
		'updated_at',
		'avatar_asset_id',
		'background',
		'background_asset_id'
	],
	site_page_assets: ['page_key', 'asset_id', 'created_at'],
	site_pages: [
		'page_key',
		'content_md',
		'content_html',
		'toc',
		'content_version',
		'created_at',
		'updated_at'
	],
	slug_redirects: ['id', 'old_slug', 'post_id', 'created_at'],
	tags: ['id', 'name', 'slug', 'created_at', 'updated_at']
} as const;

const expectedForeignKeys = [
	'audit_logs_actor_user_id_auth_users_id_fk',
	'auth_sessions_auth_token_id_auth_tokens_id_fk',
	'auth_sessions_user_id_auth_users_id_fk',
	'auth_tokens_user_id_auth_users_id_fk',
	'content_chunks_post_id_posts_id_fk',
	'friend_links_avatar_asset_id_assets_id_fk',
	'post_assets_asset_id_assets_id_fk',
	'post_assets_post_id_posts_id_fk',
	'post_publication_tags_post_id_post_publications_post_id_fk',
	'post_publication_tags_tag_id_tags_id_fk',
	'post_publications_category_id_categories_id_fk',
	'post_publications_post_id_posts_id_fk',
	'post_revisions_post_id_posts_id_fk',
	'post_tags_post_id_posts_id_fk',
	'post_tags_tag_id_tags_id_fk',
	'posts_category_id_categories_id_fk',
	'posts_cover_asset_id_assets_id_fk',
	'site_configs_avatar_asset_id_assets_id_fk',
	'site_configs_background_asset_id_assets_id_fk',
	'site_page_assets_asset_id_assets_id_fk',
	'site_page_assets_page_key_site_pages_page_key_fk',
	'slug_redirects_post_id_posts_id_fk'
];

const expectedIndexes = [
	'assets_content_hash_idx',
	'assets_object_key_key',
	'audit_logs_actor_created_at_idx',
	'audit_logs_created_at_idx',
	'audit_logs_entity_idx',
	'auth_sessions_token_hash_key',
	'auth_sessions_user_active_idx',
	'auth_tokens_token_hash_key',
	'auth_tokens_user_active_idx',
	'auth_users_display_name_lower_key',
	'auth_users_single_t0_key',
	'categories_name_lower_key',
	'categories_slug_key',
	'content_chunks_content_hash_idx',
	'content_chunks_content_trgm_idx',
	'content_chunks_post_version_chunk_key',
	'content_chunks_post_version_idx',
	'content_chunks_vector_id_key',
	'friend_links_avatar_asset_id_idx',
	'friend_links_enabled_sort_idx',
	'post_assets_asset_id_idx',
	'post_publication_tags_tag_id_idx',
	'post_publications_category_published_at_idx',
	'post_publications_published_at_idx',
	'post_publications_slug_key',
	'post_publications_title_trgm_idx',
	'post_revisions_post_created_at_idx',
	'post_revisions_post_version_key',
	'post_tags_tag_id_idx',
	'posts_category_status_published_at_idx',
	'posts_excerpt_trgm_idx',
	'posts_slug_key',
	'posts_status_published_at_idx',
	'posts_title_trgm_idx',
	'site_configs_avatar_asset_id_idx',
	'site_configs_background_asset_id_idx',
	'site_page_assets_asset_id_idx',
	'slug_redirects_old_slug_key',
	'slug_redirects_post_id_idx',
	'tags_name_lower_key',
	'tags_slug_key'
];

describe('PostgreSQL schema', () => {
	let connection: DatabaseConnection;

	beforeAll(() => {
		loadLocalEnvironment();
		connection = createDatabaseConnection(localDatabaseUrl(), {
			maxConnections: 1
		});
	});

	afterAll(async () => {
		await connection?.close();
	});

	it('connects to the expected database through Drizzle', async () => {
		const [database] = await connection.client<{ name: string }[]>`
			SELECT current_database() AS name
		`;
		const rows = await connection.db.select({ id: posts.id }).from(posts).limit(1);

		expect(database?.name).toBe(DATABASE_NAME);
		expect(rows.length).toBeLessThanOrEqual(1);
	});

	it('has every expected table and column', async () => {
		const rows = await connection.client<{ table_name: string; column_name: string }[]>`
			SELECT table_name, column_name
			FROM information_schema.columns
			WHERE table_schema = 'public'
			ORDER BY table_name, ordinal_position
		`;
		const actual = Object.fromEntries(
			Object.keys(expectedColumns).map((tableName) => [
				tableName,
				rows.filter((row) => row.table_name === tableName).map((row) => row.column_name)
			])
		);
		const actualTableNames = [...new Set(rows.map((row) => row.table_name))];

		expect(actualTableNames).toEqual(Object.keys(expectedColumns));
		expect(actual).toEqual(expectedColumns);
	});

	it('has the required extensions and enum values', async () => {
		const extensions = await connection.client<{ extname: string }[]>`
			SELECT extname FROM pg_extension WHERE extname = 'pg_trgm'
		`;
		const enumRows = await connection.client<{ type_name: string; value: string }[]>`
			SELECT type.typname AS type_name, enum.enumlabel AS value
			FROM pg_type AS type
			JOIN pg_enum AS enum ON enum.enumtypid = type.oid
			WHERE type.typname IN ('auth_role', 'post_status', 'post_indexing_status')
			ORDER BY type.typname, enum.enumsortorder
		`;

		expect(extensions.map((row) => row.extname)).toEqual(['pg_trgm']);
		expect(enumRows).toEqual([
			{ type_name: 'auth_role', value: 't0' },
			{ type_name: 'auth_role', value: 't1' },
			{ type_name: 'post_indexing_status', value: 'pending' },
			{ type_name: 'post_indexing_status', value: 'processing' },
			{ type_name: 'post_indexing_status', value: 'ready' },
			{ type_name: 'post_indexing_status', value: 'failed' },
			{ type_name: 'post_status', value: 'draft' },
			{ type_name: 'post_status', value: 'published' }
		]);
	});

	it('has all primary keys, foreign keys, and performance indexes', async () => {
		const tablesWithoutPrimaryKeys = await connection.client<{ table_name: string }[]>`
			SELECT candidate.table_name
			FROM information_schema.tables AS candidate
			WHERE candidate.table_schema = 'public'
				AND candidate.table_type = 'BASE TABLE'
				AND NOT EXISTS (
					SELECT 1
					FROM information_schema.table_constraints AS candidate_constraint
					WHERE candidate_constraint.table_schema = candidate.table_schema
						AND candidate_constraint.table_name = candidate.table_name
						AND candidate_constraint.constraint_type = 'PRIMARY KEY'
				)
		`;
		const foreignKeys = await connection.client<{ name: string }[]>`
			SELECT conname AS name
			FROM pg_constraint
			WHERE contype = 'f' AND connamespace = 'public'::regnamespace
			ORDER BY conname
		`;
		const indexes = await connection.client<{ indexname: string }[]>`
			SELECT indexname
			FROM pg_indexes
			WHERE schemaname = 'public'
			ORDER BY indexname
		`;
		const actualExpectedIndexes = indexes
			.map((row) => row.indexname)
			.filter((name) => expectedIndexes.includes(name as (typeof expectedIndexes)[number]));

		expect(tablesWithoutPrimaryKeys).toEqual([]);
		expect(foreignKeys.map((row) => row.name)).toEqual(expectedForeignKeys);
		expect(actualExpectedIndexes).toEqual([...expectedIndexes].sort());
	});
});
