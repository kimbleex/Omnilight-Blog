CREATE TABLE IF NOT EXISTS omnilight_schema_migrations (
	name text PRIMARY KEY,
	checksum varchar(64) NOT NULL,
	applied_at timestamptz NOT NULL DEFAULT now()
);
