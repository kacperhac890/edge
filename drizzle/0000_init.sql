CREATE TABLE "analyses" (
	"id" serial PRIMARY KEY NOT NULL,
	"run_id" integer NOT NULL,
	"event_id" text NOT NULL,
	"stage" text NOT NULL,
	"confidence" text NOT NULL,
	"rejection_codes" jsonb NOT NULL,
	"data_quality" real NOT NULL,
	"market" text,
	"selection" text,
	"line" double precision,
	"bookmaker" text,
	"price" double precision,
	"model_prob" double precision,
	"market_prob" double precision,
	"blended_prob" double precision,
	"ev" double precision,
	"detail" jsonb NOT NULL,
	"narrative" jsonb,
	"narrative_source" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "analysis_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"slate_date" date NOT NULL,
	"mode" text NOT NULL,
	"trigger" text NOT NULL,
	"status" text NOT NULL,
	"as_of" timestamp with time zone NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"counts" jsonb,
	"steps" jsonb NOT NULL,
	"settings" jsonb NOT NULL,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "api_cache" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "coupons" (
	"id" serial PRIMARY KEY NOT NULL,
	"slate_date" date NOT NULL,
	"number" integer NOT NULL,
	"run_id" integer NOT NULL,
	"mode" text NOT NULL,
	"bookmaker" text NOT NULL,
	"total_odds" double precision NOT NULL,
	"legs" integer NOT NULL,
	"combined_prob" double precision NOT NULL,
	"summary" text NOT NULL,
	"validation" jsonb NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "dossiers" (
	"event_id" text PRIMARY KEY NOT NULL,
	"sport" text NOT NULL,
	"data" jsonb NOT NULL,
	"sources" jsonb NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "event_mappings" (
	"source" text NOT NULL,
	"external_id" text NOT NULL,
	"event_id" text NOT NULL,
	"match_score" real NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_mappings_source_external_id_pk" PRIMARY KEY("source","external_id")
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" text PRIMARY KEY NOT NULL,
	"slate_date" date NOT NULL,
	"sport" text NOT NULL,
	"competition_id" text NOT NULL,
	"competition_name" text NOT NULL,
	"country" text,
	"tier" integer,
	"is_friendly" boolean DEFAULT false NOT NULL,
	"home_id" text NOT NULL,
	"home_name" text NOT NULL,
	"away_id" text NOT NULL,
	"away_name" text NOT NULL,
	"start_time" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"source" text NOT NULL,
	"source_event_id" text NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"details" jsonb,
	"fetched_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "odds_quotes" (
	"id" serial PRIMARY KEY NOT NULL,
	"event_id" text NOT NULL,
	"bookmaker" text NOT NULL,
	"market" text NOT NULL,
	"selection" text NOT NULL,
	"line" double precision,
	"price" double precision NOT NULL,
	"available" boolean NOT NULL,
	"last_update" timestamp with time zone NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	"source" text NOT NULL,
	"source_event_id" text
);
--> statement-breakpoint
CREATE TABLE "pick_checks" (
	"id" serial PRIMARY KEY NOT NULL,
	"pick_id" integer NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"price_now" double precision,
	"available" boolean NOT NULL,
	"lineup_status" text NOT NULL,
	"alerts" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "picks" (
	"id" serial PRIMARY KEY NOT NULL,
	"coupon_id" integer NOT NULL,
	"slate_date" date NOT NULL,
	"event_id" text NOT NULL,
	"analysis_id" integer NOT NULL,
	"market" text NOT NULL,
	"selection" text NOT NULL,
	"line" double precision,
	"bookmaker" text NOT NULL,
	"price" double precision NOT NULL,
	"model_prob" double precision NOT NULL,
	"blended_prob" double precision NOT NULL,
	"confidence" text NOT NULL,
	"start_time" timestamp with time zone NOT NULL,
	"recommended_at" timestamp with time zone NOT NULL,
	"result" text DEFAULT 'PENDING' NOT NULL,
	"final_score" text,
	"settled_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "source_health" (
	"source" text PRIMARY KEY NOT NULL,
	"last_ok_at" timestamp with time zone,
	"last_error_at" timestamp with time zone,
	"last_error" text,
	"requests_day" date,
	"requests_today" integer DEFAULT 0 NOT NULL,
	"last_latency_ms" integer
);
--> statement-breakpoint
ALTER TABLE "analyses" ADD CONSTRAINT "analyses_run_id_analysis_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."analysis_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analyses" ADD CONSTRAINT "analyses_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_run_id_analysis_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."analysis_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dossiers" ADD CONSTRAINT "dossiers_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_mappings" ADD CONSTRAINT "event_mappings_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "odds_quotes" ADD CONSTRAINT "odds_quotes_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pick_checks" ADD CONSTRAINT "pick_checks_pick_id_picks_id_fk" FOREIGN KEY ("pick_id") REFERENCES "public"."picks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "picks" ADD CONSTRAINT "picks_coupon_id_coupons_id_fk" FOREIGN KEY ("coupon_id") REFERENCES "public"."coupons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "picks" ADD CONSTRAINT "picks_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "picks" ADD CONSTRAINT "picks_analysis_id_analyses_id_fk" FOREIGN KEY ("analysis_id") REFERENCES "public"."analyses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "analyses_run_event_uq" ON "analyses" USING btree ("run_id","event_id");--> statement-breakpoint
CREATE INDEX "analyses_event_idx" ON "analyses" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "runs_slate_idx" ON "analysis_runs" USING btree ("slate_date","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "coupons_slate_number_uq" ON "coupons" USING btree ("slate_date","number");--> statement-breakpoint
CREATE UNIQUE INDEX "events_source_uq" ON "events" USING btree ("source","source_event_id");--> statement-breakpoint
CREATE INDEX "events_slate_idx" ON "events" USING btree ("slate_date");--> statement-breakpoint
CREATE INDEX "odds_event_idx" ON "odds_quotes" USING btree ("event_id","fetched_at");--> statement-breakpoint
CREATE INDEX "pick_checks_pick_idx" ON "pick_checks" USING btree ("pick_id");--> statement-breakpoint
CREATE UNIQUE INDEX "picks_slate_event_uq" ON "picks" USING btree ("slate_date","event_id");--> statement-breakpoint
CREATE INDEX "picks_coupon_idx" ON "picks" USING btree ("coupon_id");