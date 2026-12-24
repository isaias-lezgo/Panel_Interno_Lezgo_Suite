-- Solo crea las tablas de Clientes nuevos. No toca ninguna otra.
CREATE TABLE "new_client_alerts" (
	"ghl_location_id" text PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'held' NOT NULL,
	"seller_id" text,
	"seller_name" text,
	"message" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone,
	"ghl_message_id" text,
	"error" text
);

CREATE TABLE "new_client_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"required" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"operations" jsonb,
	"users" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"scanned_at" timestamp with time zone
);

CREATE TABLE "new_client_steps" (
	"ghl_location_id" text NOT NULL,
	"step" text NOT NULL,
	"source" text NOT NULL,
	"completed_at" timestamp with time zone NOT NULL,
	"detail" text,
	CONSTRAINT "new_client_steps_ghl_location_id_step_source_pk" PRIMARY KEY("ghl_location_id","step","source")
);

CREATE TABLE "new_clients" (
	"ghl_location_id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"status" text NOT NULL,
	"origin" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"contacts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"seller" jsonb,
	"reading" jsonb,
	"read_at" timestamp with time zone,
	"first_seen_at" timestamp with time zone NOT NULL
);

ALTER TABLE "new_client_alerts" ADD CONSTRAINT "new_client_alerts_ghl_location_id_new_clients_ghl_location_id_fk" FOREIGN KEY ("ghl_location_id") REFERENCES "public"."new_clients"("ghl_location_id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "new_client_steps" ADD CONSTRAINT "new_client_steps_ghl_location_id_new_clients_ghl_location_id_fk" FOREIGN KEY ("ghl_location_id") REFERENCES "public"."new_clients"("ghl_location_id") ON DELETE cascade ON UPDATE no action;
