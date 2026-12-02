import { sql } from 'drizzle-orm';
import {
	bigint,
	boolean,
	check,
	index,
	integer,
	jsonb,
	pgEnum,
	pgTable,
	primaryKey,
	text,
	timestamp,
	uniqueIndex,
	uuid,
	varchar
} from 'drizzle-orm/pg-core';

const timestamps = {
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
	updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
};

export const postStatus = pgEnum('post_status', ['draft', 'published']);
export const postIndexingStatus = pgEnum('post_indexing_status', [
	'pending',
	'processing',
	'ready',
	'failed'
]);
export const authRole = pgEnum('auth_role', ['t0', 't1']);

export interface TocEntry {
	depth: 2 | 3 | 4;
	text: string;
	anchor: string;
	children?: TocEntry[];
}

export const categories = pgTable(
	'categories',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		name: text('name').notNull(),
		slug: text('slug').notNull(),
		description: text('description'),
		...timestamps
	},
	(table) => [
		uniqueIndex('categories_slug_key').on(table.slug),
		uniqueIndex('categories_name_lower_key').on(sql`lower(${table.name})`),
		check('categories_name_not_blank', sql`btrim(${table.name}) <> ''`),
		check('categories_slug_not_blank', sql`btrim(${table.slug}) <> ''`)
	]
);

export const tags = pgTable(
	'tags',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		name: text('name').notNull(),
		slug: text('slug').notNull(),
		...timestamps
	},
	(table) => [
		uniqueIndex('tags_slug_key').on(table.slug),
		uniqueIndex('tags_name_lower_key').on(sql`lower(${table.name})`),
		check('tags_name_not_blank', sql`btrim(${table.name}) <> ''`),
		check('tags_slug_not_blank', sql`btrim(${table.slug}) <> ''`)
	]
);

export const assets = pgTable(
	'assets',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		objectKey: text('object_key').notNull(),
		originalName: text('original_name').notNull(),
		mimeType: text('mime_type').notNull(),
		byteSize: bigint('byte_size', { mode: 'number' }).notNull(),
		width: integer('width'),
		height: integer('height'),
		contentHash: varchar('content_hash', { length: 64 }).notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		deletedAt: timestamp('deleted_at', { withTimezone: true })
	},
	(table) => [
		uniqueIndex('assets_object_key_key').on(table.objectKey),
		index('assets_content_hash_idx').on(table.contentHash),
		check('assets_byte_size_nonnegative', sql`${table.byteSize} >= 0`),
		check('assets_width_positive', sql`${table.width} IS NULL OR ${table.width} > 0`),
		check('assets_height_positive', sql`${table.height} IS NULL OR ${table.height} > 0`)
	]
);

export const friendLinks = pgTable(
	'friend_links',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		title: text('title').notNull(),
		url: text('url').notNull(),
		avatarUrl: text('avatar_url'),
		avatarAssetId: uuid('avatar_asset_id').references(() => assets.id, { onDelete: 'restrict' }),
		description: text('description').notNull().default(''),
		tags: jsonb('tags').$type<string[]>().notNull().default([]),
		sortOrder: integer('sort_order').notNull().default(0),
		enabled: boolean('enabled').notNull().default(true),
		...timestamps
	},
	(table) => [
		index('friend_links_enabled_sort_idx').on(table.enabled, table.sortOrder, table.createdAt),
		index('friend_links_avatar_asset_id_idx').on(table.avatarAssetId),
		check('friend_links_title_not_blank', sql`btrim(${table.title}) <> ''`),
		check('friend_links_url_not_blank', sql`btrim(${table.url}) <> ''`),
		check(
			'friend_links_avatar_source_required',
			sql`(${table.avatarUrl} IS NOT NULL) <> (${table.avatarAssetId} IS NOT NULL)`
		),
		check(
			'friend_links_avatar_url_not_blank',
			sql`${table.avatarUrl} IS NULL OR btrim(${table.avatarUrl}) <> ''`
		)
	]
);

export const posts = pgTable(
	'posts',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		slug: text('slug').notNull(),
		title: text('title').notNull(),
		excerpt: text('excerpt'),
		coverAssetId: uuid('cover_asset_id').references(() => assets.id, { onDelete: 'set null' }),
		categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'set null' }),
		status: postStatus('status').notNull().default('draft'),
		contentMd: text('content_md').notNull().default(''),
		contentHtml: text('content_html').notNull().default(''),
		toc: jsonb('toc').$type<TocEntry[]>().notNull().default([]),
		contentVersion: integer('content_version').notNull().default(1),
		indexedVersion: integer('indexed_version'),
		indexingStatus: postIndexingStatus('indexing_status').notNull().default('pending'),
		publishedAt: timestamp('published_at', { withTimezone: true }),
		...timestamps,
		deletedAt: timestamp('deleted_at', { withTimezone: true })
	},
	(table) => [
		uniqueIndex('posts_slug_key').on(table.slug),
		index('posts_status_published_at_idx')
			.on(table.status, table.publishedAt.desc())
			.where(sql`${table.deletedAt} IS NULL`),
		index('posts_category_status_published_at_idx')
			.on(table.categoryId, table.status, table.publishedAt.desc())
			.where(sql`${table.deletedAt} IS NULL`),
		index('posts_title_trgm_idx').using('gin', table.title.asc().op('gin_trgm_ops')),
		index('posts_excerpt_trgm_idx')
			.using('gin', table.excerpt.asc().op('gin_trgm_ops'))
			.where(sql`${table.deletedAt} IS NULL`),
		check('posts_slug_not_blank', sql`btrim(${table.slug}) <> ''`),
		check('posts_title_not_blank', sql`btrim(${table.title}) <> ''`),
		check('posts_content_version_positive', sql`${table.contentVersion} > 0`),
		check(
			'posts_indexed_version_valid',
			sql`${table.indexedVersion} IS NULL OR ${table.indexedVersion} > 0`
		),
		check(
			'posts_published_at_required',
			sql`${table.status} <> 'published' OR ${table.publishedAt} IS NOT NULL`
		)
	]
);

export const sitePages = pgTable(
	'site_pages',
	{
		pageKey: varchar('page_key', { length: 80 }).primaryKey(),
		contentMd: text('content_md').notNull().default(''),
		contentHtml: text('content_html').notNull().default(''),
		toc: jsonb('toc').$type<TocEntry[]>().notNull().default([]),
		contentVersion: integer('content_version').notNull().default(1),
		...timestamps
	},
	(table) => [
		check('site_pages_page_key_not_blank', sql`btrim(${table.pageKey}) <> ''`),
		check('site_pages_content_version_positive', sql`${table.contentVersion} > 0`)
	]
);

export const siteConfigs = pgTable(
	'site_configs',
	{
		configKey: varchar('config_key', { length: 32 }).primaryKey().default('default'),
		title: text('title').notNull(),
		avatar: text('avatar').notNull(),
		avatarAssetId: uuid('avatar_asset_id').references(() => assets.id, { onDelete: 'restrict' }),
		avatarAlt: text('avatar_alt').notNull(),
		adminTitle: text('admin_title').notNull(),
		adminName: text('admin_name').notNull(),
		// Home background image (always an uploaded R2 asset); null uses the
		// generated wallpaper.
		background: text('background'),
		backgroundAssetId: uuid('background_asset_id').references(() => assets.id, { onDelete: 'restrict' }),
		...timestamps
	},
	(table) => [
		index('site_configs_avatar_asset_id_idx').on(table.avatarAssetId),
		index('site_configs_background_asset_id_idx').on(table.backgroundAssetId),
		check(
			'site_configs_background_pair',
			sql`(${table.background} IS NULL) = (${table.backgroundAssetId} IS NULL)`
		),
		check('site_configs_key_not_blank', sql`btrim(${table.configKey}) <> ''`),
		check('site_configs_title_not_blank', sql`btrim(${table.title}) <> ''`),
		check('site_configs_avatar_not_blank', sql`btrim(${table.avatar}) <> ''`),
		check('site_configs_avatar_alt_not_blank', sql`btrim(${table.avatarAlt}) <> ''`),
		check('site_configs_admin_title_not_blank', sql`btrim(${table.adminTitle}) <> ''`),
		check('site_configs_admin_name_not_blank', sql`btrim(${table.adminName}) <> ''`)
	]
);

export const postAssets = pgTable(
	'post_assets',
	{
		postId: uuid('post_id')
			.notNull()
			.references(() => posts.id, { onDelete: 'cascade' }),
		assetId: uuid('asset_id')
			.notNull()
			.references(() => assets.id, { onDelete: 'cascade' }),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [
		primaryKey({ name: 'post_assets_pkey', columns: [table.postId, table.assetId] }),
		index('post_assets_asset_id_idx').on(table.assetId)
	]
);

export const sitePageAssets = pgTable(
	'site_page_assets',
	{
		pageKey: varchar('page_key', { length: 80 })
			.notNull()
			.references(() => sitePages.pageKey, { onDelete: 'cascade' }),
		assetId: uuid('asset_id')
			.notNull()
			.references(() => assets.id, { onDelete: 'cascade' }),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [
		primaryKey({ name: 'site_page_assets_pkey', columns: [table.pageKey, table.assetId] }),
		index('site_page_assets_asset_id_idx').on(table.assetId)
	]
);

export const postRevisions = pgTable(
	'post_revisions',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		postId: uuid('post_id')
			.notNull()
			.references(() => posts.id, { onDelete: 'cascade' }),
		version: integer('version').notNull(),
		title: text('title').notNull(),
		excerpt: text('excerpt'),
		contentMd: text('content_md').notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [
		uniqueIndex('post_revisions_post_version_key').on(table.postId, table.version),
		index('post_revisions_post_created_at_idx').on(table.postId, table.createdAt.desc()),
		check('post_revisions_version_positive', sql`${table.version} > 0`)
	]
);

export const postTags = pgTable(
	'post_tags',
	{
		postId: uuid('post_id')
			.notNull()
			.references(() => posts.id, { onDelete: 'cascade' }),
		tagId: uuid('tag_id')
			.notNull()
			.references(() => tags.id, { onDelete: 'cascade' }),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [
		primaryKey({ name: 'post_tags_pkey', columns: [table.postId, table.tagId] }),
		index('post_tags_tag_id_idx').on(table.tagId)
	]
);

export const postPublications = pgTable(
	'post_publications',
	{
		postId: uuid('post_id')
			.primaryKey()
			.references(() => posts.id, { onDelete: 'cascade' }),
		postVersion: integer('post_version').notNull(),
		slug: text('slug').notNull(),
		title: text('title').notNull(),
		excerpt: text('excerpt'),
		categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'set null' }),
		contentMd: text('content_md').notNull(),
		contentHtml: text('content_html').notNull(),
		toc: jsonb('toc').$type<TocEntry[]>().notNull().default([]),
		publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [
		uniqueIndex('post_publications_slug_key').on(table.slug),
		index('post_publications_published_at_idx').on(table.publishedAt.desc()),
		index('post_publications_category_published_at_idx').on(
			table.categoryId,
			table.publishedAt.desc()
		),
		index('post_publications_title_trgm_idx').using('gin', table.title.asc().op('gin_trgm_ops')),
		check('post_publications_version_positive', sql`${table.postVersion} > 0`),
		check('post_publications_slug_not_blank', sql`btrim(${table.slug}) <> ''`),
		check('post_publications_title_not_blank', sql`btrim(${table.title}) <> ''`)
	]
);

export const postPublicationTags = pgTable(
	'post_publication_tags',
	{
		postId: uuid('post_id')
			.notNull()
			.references(() => postPublications.postId, { onDelete: 'cascade' }),
		tagId: uuid('tag_id')
			.notNull()
			.references(() => tags.id, { onDelete: 'cascade' }),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [
		primaryKey({ name: 'post_publication_tags_pkey', columns: [table.postId, table.tagId] }),
		index('post_publication_tags_tag_id_idx').on(table.tagId)
	]
);

export const slugRedirects = pgTable(
	'slug_redirects',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		oldSlug: text('old_slug').notNull(),
		postId: uuid('post_id')
			.notNull()
			.references(() => posts.id, { onDelete: 'cascade' }),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [
		uniqueIndex('slug_redirects_old_slug_key').on(table.oldSlug),
		index('slug_redirects_post_id_idx').on(table.postId),
		check('slug_redirects_old_slug_not_blank', sql`btrim(${table.oldSlug}) <> ''`)
	]
);

export const authUsers = pgTable(
	'auth_users',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		displayName: text('display_name').notNull(),
		role: authRole('role').notNull(),
		enabled: boolean('enabled').notNull().default(true),
		authVersion: integer('auth_version').notNull().default(1),
		...timestamps
	},
	(table) => [
		uniqueIndex('auth_users_display_name_lower_key').on(sql`lower(${table.displayName})`),
		uniqueIndex('auth_users_single_t0_key')
			.on(table.role)
			.where(sql`${table.role} = 't0'`),
		check('auth_users_display_name_not_blank', sql`btrim(${table.displayName}) <> ''`),
		check('auth_users_auth_version_positive', sql`${table.authVersion} > 0`)
	]
);

export const authTokens = pgTable(
	'auth_tokens',
	{
		id: uuid('id').primaryKey(),
		userId: uuid('user_id')
			.notNull()
			.references(() => authUsers.id, { onDelete: 'cascade' }),
		name: text('name').notNull(),
		tokenHash: varchar('token_hash', { length: 64 }).notNull(),
		tokenPrefix: varchar('token_prefix', { length: 32 }).notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		expiresAt: timestamp('expires_at', { withTimezone: true }),
		lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
		revokedAt: timestamp('revoked_at', { withTimezone: true })
	},
	(table) => [
		uniqueIndex('auth_tokens_token_hash_key').on(table.tokenHash),
		index('auth_tokens_user_active_idx')
			.on(table.userId, table.createdAt.desc())
			.where(sql`${table.revokedAt} IS NULL`),
		check('auth_tokens_name_not_blank', sql`btrim(${table.name}) <> ''`),
		check(
			'auth_tokens_expiry_after_creation',
			sql`${table.expiresAt} IS NULL OR ${table.expiresAt} > ${table.createdAt}`
		)
	]
);

export const authSessions = pgTable(
	'auth_sessions',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		userId: uuid('user_id')
			.notNull()
			.references(() => authUsers.id, { onDelete: 'cascade' }),
		authTokenId: uuid('auth_token_id')
			.notNull()
			.references(() => authTokens.id, { onDelete: 'cascade' }),
		displayName: text('display_name').notNull(),
		tokenHash: varchar('token_hash', { length: 64 }).notNull(),
		authVersion: integer('auth_version').notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
		lastUsedAt: timestamp('last_used_at', { withTimezone: true }).notNull().defaultNow(),
		revokedAt: timestamp('revoked_at', { withTimezone: true }),
		userAgentHash: varchar('user_agent_hash', { length: 64 }),
		ipHash: varchar('ip_hash', { length: 64 })
	},
	(table) => [
		uniqueIndex('auth_sessions_token_hash_key').on(table.tokenHash),
		index('auth_sessions_user_active_idx')
			.on(table.userId, table.expiresAt)
			.where(sql`${table.revokedAt} IS NULL`),
		check('auth_sessions_auth_version_positive', sql`${table.authVersion} > 0`),
		check('auth_sessions_expiry_after_creation', sql`${table.expiresAt} > ${table.createdAt}`)
	]
);

export const contentChunks = pgTable(
	'content_chunks',
	{
		id: uuid('id').primaryKey(),
		postId: uuid('post_id')
			.notNull()
			.references(() => posts.id, { onDelete: 'cascade' }),
		postVersion: integer('post_version').notNull(),
		chunkIndex: integer('chunk_index').notNull(),
		heading: text('heading'),
		anchor: text('anchor'),
		headingPath: jsonb('heading_path').$type<string[]>().notNull().default([]),
		blockStart: integer('block_start').notNull(),
		blockEnd: integer('block_end').notNull(),
		sourceStartLine: integer('source_start_line').notNull(),
		sourceEndLine: integer('source_end_line').notNull(),
		partIndex: integer('part_index').notNull().default(0),
		partCount: integer('part_count').notNull().default(1),
		content: text('content').notNull(),
		tokenCount: integer('token_count').notNull(),
		contentHash: varchar('content_hash', { length: 64 }).notNull(),
		vectorId: text('vector_id').notNull(),
		embeddingModel: text('embedding_model').notNull(),
		indexedAt: timestamp('indexed_at', { withTimezone: true }),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [
		uniqueIndex('content_chunks_post_version_chunk_key').on(
			table.postId,
			table.postVersion,
			table.chunkIndex
		),
		uniqueIndex('content_chunks_vector_id_key').on(table.vectorId),
		index('content_chunks_post_version_idx').on(table.postId, table.postVersion),
		index('content_chunks_content_hash_idx').on(table.contentHash),
		index('content_chunks_content_trgm_idx').using(
			'gin',
			table.content.asc().op('gin_trgm_ops')
		),
		check('content_chunks_post_version_positive', sql`${table.postVersion} > 0`),
		check('content_chunks_chunk_index_nonnegative', sql`${table.chunkIndex} >= 0`),
		check('content_chunks_token_count_nonnegative', sql`${table.tokenCount} >= 0`),
		check(
				'content_chunks_block_range_valid',
				sql`${table.blockStart} > 0 AND ${table.blockEnd} >= ${table.blockStart}`
		),
		check(
				'content_chunks_source_line_range_valid',
				sql`${table.sourceStartLine} > 0 AND ${table.sourceEndLine} >= ${table.sourceStartLine}`
		),
		check(
				'content_chunks_part_range_valid',
				sql`${table.partIndex} >= 0 AND ${table.partCount} > 0 AND ${table.partIndex} < ${table.partCount}`
		)
		]
);

export const auditLogs = pgTable(
	'audit_logs',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		actorUserId: uuid('actor_user_id').references(() => authUsers.id, { onDelete: 'set null' }),
		action: text('action').notNull(),
		entityType: text('entity_type'),
		entityId: uuid('entity_id'),
		requestId: text('request_id'),
		ipHash: varchar('ip_hash', { length: 64 }),
		metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [
		index('audit_logs_created_at_idx').on(table.createdAt.desc()),
		index('audit_logs_actor_created_at_idx').on(table.actorUserId, table.createdAt.desc()),
		index('audit_logs_entity_idx').on(table.entityType, table.entityId),
		check('audit_logs_action_not_blank', sql`btrim(${table.action}) <> ''`)
	]
);

export type Post = typeof posts.$inferSelect;
export type NewPost = typeof posts.$inferInsert;
export type SitePage = typeof sitePages.$inferSelect;
export type FriendLink = typeof friendLinks.$inferSelect;
export type SiteConfig = typeof siteConfigs.$inferSelect;
