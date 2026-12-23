-- Solo crea las tablas de Mantenimiento. No toca ninguna otra.
CREATE TABLE "location_maintenance_snapshots" (
	"ghl_location_id" text NOT NULL,
	"day" date NOT NULL,
	"reading" jsonb NOT NULL,
	"read_at" timestamp with time zone NOT NULL,
	CONSTRAINT "location_maintenance_snapshots_ghl_location_id_day_pk" PRIMARY KEY("ghl_location_id","day")
);

CREATE TABLE "maintenance_actions" (
	"id" text PRIMARY KEY NOT NULL,
	"batch_id" text NOT NULL,
	"client_id" text NOT NULL,
	"ghl_location_id" text NOT NULL,
	"signal" text NOT NULL,
	"condition" text NOT NULL,
	"kind" text NOT NULL,
	"message" text,
	"value" real NOT NULL,
	"format" text NOT NULL,
	"better" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"undone_at" timestamp with time zone
);

CREATE TABLE "maintenance_reviews" (
	"ghl_location_id" text NOT NULL,
	"day" date NOT NULL,
	"sample" jsonb NOT NULL,
	"summary" text,
	"signals" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"paragraphs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sampled_at" timestamp with time zone NOT NULL,
	"reviewed_at" timestamp with time zone,
	CONSTRAINT "maintenance_reviews_ghl_location_id_day_pk" PRIMARY KEY("ghl_location_id","day")
);

ALTER TABLE "maintenance_actions" ADD CONSTRAINT "maintenance_actions_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;

CREATE INDEX "maintenance_actions_client_idx" ON "maintenance_actions" USING btree ("client_id");
