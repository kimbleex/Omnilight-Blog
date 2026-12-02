CREATE TABLE "friend_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"url" text NOT NULL,
	"avatar_url" text,
	"avatar_asset_id" uuid,
	"description" text DEFAULT '' NOT NULL,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "friend_links_title_not_blank" CHECK (btrim("friend_links"."title") <> ''),
	CONSTRAINT "friend_links_url_not_blank" CHECK (btrim("friend_links"."url") <> ''),
	CONSTRAINT "friend_links_avatar_source_required" CHECK (("friend_links"."avatar_url" IS NOT NULL) <> ("friend_links"."avatar_asset_id" IS NOT NULL)),
	CONSTRAINT "friend_links_avatar_url_not_blank" CHECK ("friend_links"."avatar_url" IS NULL OR btrim("friend_links"."avatar_url") <> '')
);
--> statement-breakpoint
CREATE TABLE "site_configs" (
	"config_key" varchar(32) PRIMARY KEY DEFAULT 'default' NOT NULL,
	"title" text NOT NULL,
	"avatar" text NOT NULL,
	"avatar_alt" text NOT NULL,
	"admin_title" text NOT NULL,
	"admin_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_configs_key_not_blank" CHECK (btrim("site_configs"."config_key") <> ''),
	CONSTRAINT "site_configs_title_not_blank" CHECK (btrim("site_configs"."title") <> ''),
	CONSTRAINT "site_configs_avatar_not_blank" CHECK (btrim("site_configs"."avatar") <> ''),
	CONSTRAINT "site_configs_avatar_alt_not_blank" CHECK (btrim("site_configs"."avatar_alt") <> ''),
	CONSTRAINT "site_configs_admin_title_not_blank" CHECK (btrim("site_configs"."admin_title") <> ''),
	CONSTRAINT "site_configs_admin_name_not_blank" CHECK (btrim("site_configs"."admin_name") <> '')
);
--> statement-breakpoint
ALTER TABLE "friend_links" ADD CONSTRAINT "friend_links_avatar_asset_id_assets_id_fk" FOREIGN KEY ("avatar_asset_id") REFERENCES "public"."assets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "friend_links_enabled_sort_idx" ON "friend_links" USING btree ("enabled","sort_order","created_at");--> statement-breakpoint
CREATE INDEX "friend_links_avatar_asset_id_idx" ON "friend_links" USING btree ("avatar_asset_id");--> statement-breakpoint
INSERT INTO "site_configs" (
	"config_key",
	"title",
	"avatar",
	"avatar_alt",
	"admin_title",
	"admin_name"
) VALUES (
	'default',
	'Omnilight',
	'/favicon.svg',
	'Site icon',
	'Omnilight',
	'Editor'
);
