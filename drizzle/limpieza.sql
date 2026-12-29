CREATE TABLE "location_cleanup" (
	"ghl_location_id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"date_added" timestamp with time zone,
	"gone" boolean DEFAULT false NOT NULL,
	"reading" jsonb,
	"read_at" timestamp with time zone,
	"decision" text,
	"note" text,
	"decided_at" timestamp with time zone
);
