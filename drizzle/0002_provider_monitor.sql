CREATE TABLE "provider_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"run_id" integer NOT NULL,
	"source" text NOT NULL,
	"role" text NOT NULL,
	"status" text NOT NULL,
	"sports" jsonb NOT NULL,
	"competitions" jsonb NOT NULL,
	"events_fetched" integer DEFAULT 0 NOT NULL,
	"matched" integer DEFAULT 0 NOT NULL,
	"ambiguous" integer DEFAULT 0 NOT NULL,
	"not_found" integer DEFAULT 0 NOT NULL,
	"no_data" integer DEFAULT 0 NOT NULL,
	"errors" integer DEFAULT 0 NOT NULL,
	"rate_limited" integer DEFAULT 0 NOT NULL,
	"requests" integer DEFAULT 0 NOT NULL,
	"cache_hits" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"ms" integer DEFAULT 0 NOT NULL,
	"finished_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "event_mappings" ADD COLUMN "kind" text DEFAULT 'odds' NOT NULL;--> statement-breakpoint
ALTER TABLE "event_mappings" ADD COLUMN "evidence" jsonb;--> statement-breakpoint
ALTER TABLE "provider_runs" ADD CONSTRAINT "provider_runs_run_id_analysis_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."analysis_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "provider_runs_run_idx" ON "provider_runs" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "provider_runs_source_idx" ON "provider_runs" USING btree ("source");