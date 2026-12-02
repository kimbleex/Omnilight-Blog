ALTER TABLE "site_configs" ADD COLUMN "background" text;--> statement-breakpoint
ALTER TABLE "site_configs" ADD COLUMN "background_asset_id" uuid;--> statement-breakpoint
ALTER TABLE "site_configs" ADD CONSTRAINT "site_configs_background_asset_id_assets_id_fk" FOREIGN KEY ("background_asset_id") REFERENCES "public"."assets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "site_configs_background_asset_id_idx" ON "site_configs" USING btree ("background_asset_id");--> statement-breakpoint
ALTER TABLE "site_configs" ADD CONSTRAINT "site_configs_background_pair" CHECK (("site_configs"."background" IS NULL) = ("site_configs"."background_asset_id" IS NULL));