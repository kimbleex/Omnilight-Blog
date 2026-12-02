CREATE TABLE "post_assets" (
	"post_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "post_assets_pkey" PRIMARY KEY("post_id","asset_id")
);
--> statement-breakpoint
CREATE TABLE "site_page_assets" (
	"page_key" varchar(80) NOT NULL,
	"asset_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_page_assets_pkey" PRIMARY KEY("page_key","asset_id")
);
--> statement-breakpoint
ALTER TABLE "post_assets" ADD CONSTRAINT "post_assets_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post_assets" ADD CONSTRAINT "post_assets_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_page_assets" ADD CONSTRAINT "site_page_assets_page_key_site_pages_page_key_fk" FOREIGN KEY ("page_key") REFERENCES "public"."site_pages"("page_key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_page_assets" ADD CONSTRAINT "site_page_assets_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "post_assets_asset_id_idx" ON "post_assets" USING btree ("asset_id");--> statement-breakpoint
CREATE INDEX "site_page_assets_asset_id_idx" ON "site_page_assets" USING btree ("asset_id");--> statement-breakpoint
INSERT INTO "post_assets" ("post_id", "asset_id")
SELECT DISTINCT posts."id", assets."id"
FROM "posts"
INNER JOIN "assets" ON position(assets."object_key" in posts."content_md") > 0
WHERE posts."deleted_at" IS NULL AND assets."deleted_at" IS NULL
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "site_page_assets" ("page_key", "asset_id")
SELECT DISTINCT pages."page_key", assets."id"
FROM "site_pages" AS pages
INNER JOIN "assets" ON position(assets."object_key" in pages."content_md") > 0
WHERE assets."deleted_at" IS NULL
ON CONFLICT DO NOTHING;
