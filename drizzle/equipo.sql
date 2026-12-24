-- Solo crea las tablas de Equipo. No toca ninguna otra.
CREATE TABLE "team_activities" (
	"id" text PRIMARY KEY NOT NULL,
	"day" date NOT NULL,
	"starts_at" timestamp with time zone,
	"person" text,
	"client_id" text,
	"ghl_location_id" text,
	"client_name" text,
	"internal" boolean DEFAULT false NOT NULL,
	"body" text NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"topic" text,
	"unverified" boolean DEFAULT false NOT NULL,
	"edited" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"discarded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "team_activity_changes" (
	"id" text PRIMARY KEY NOT NULL,
	"activity_id" text NOT NULL,
	"action" text NOT NULL,
	"by" text NOT NULL,
	"before" jsonb NOT NULL,
	"after" jsonb NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "team_activity_sources" (
	"ref" text PRIMARY KEY NOT NULL,
	"activity_id" text NOT NULL,
	"source" text NOT NULL,
	"url" text,
	"title" text
);

ALTER TABLE "team_activities" ADD CONSTRAINT "team_activities_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE set null ON UPDATE no action;

ALTER TABLE "team_activity_changes" ADD CONSTRAINT "team_activity_changes_activity_id_team_activities_id_fk" FOREIGN KEY ("activity_id") REFERENCES "public"."team_activities"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "team_activity_sources" ADD CONSTRAINT "team_activity_sources_activity_id_team_activities_id_fk" FOREIGN KEY ("activity_id") REFERENCES "public"."team_activities"("id") ON DELETE cascade ON UPDATE no action;

CREATE INDEX "team_activities_day_idx" ON "team_activities" USING btree ("day");

CREATE INDEX "team_activity_sources_activity_idx" ON "team_activity_sources" USING btree ("activity_id");
