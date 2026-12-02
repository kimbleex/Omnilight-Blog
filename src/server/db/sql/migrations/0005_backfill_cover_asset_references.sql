INSERT INTO "post_assets" ("post_id", "asset_id")
SELECT posts."id", posts."cover_asset_id"
FROM "posts"
INNER JOIN "assets" ON assets."id" = posts."cover_asset_id"
WHERE posts."deleted_at" IS NULL
	AND posts."cover_asset_id" IS NOT NULL
	AND assets."deleted_at" IS NULL
ON CONFLICT DO NOTHING;
