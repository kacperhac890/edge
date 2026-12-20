CREATE TABLE "value_bets" (
	"id" serial PRIMARY KEY NOT NULL,
	"slate_date" date NOT NULL,
	"run_id" integer NOT NULL,
	"event_id" text NOT NULL,
	"market" text NOT NULL,
	"selection" text NOT NULL,
	"line" double precision,
	"bookmaker" text NOT NULL,
	"price" double precision NOT NULL,
	"fair_prob" double precision NOT NULL,
	"books" integer NOT NULL,
	"start_time" timestamp with time zone NOT NULL,
	"found_at" timestamp with time zone NOT NULL,
	"result" text DEFAULT 'PENDING' NOT NULL,
	"final_score" text,
	"closing_prob" double precision,
	"settled_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "value_bets" ADD CONSTRAINT "value_bets_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "value_bets_event_uq" ON "value_bets" USING btree ("event_id");--> statement-breakpoint
-- A find is evidence of the trial: what, where and at what price never changes.
CREATE OR REPLACE FUNCTION edge_freeze_value_bet() RETURNS trigger AS $$
BEGIN
  IF NEW.slate_date IS DISTINCT FROM OLD.slate_date
     OR NEW.run_id IS DISTINCT FROM OLD.run_id
     OR NEW.event_id IS DISTINCT FROM OLD.event_id
     OR NEW.market IS DISTINCT FROM OLD.market
     OR NEW.selection IS DISTINCT FROM OLD.selection
     OR NEW.line IS DISTINCT FROM OLD.line
     OR NEW.bookmaker IS DISTINCT FROM OLD.bookmaker
     OR NEW.price IS DISTINCT FROM OLD.price
     OR NEW.fair_prob IS DISTINCT FROM OLD.fair_prob
     OR NEW.books IS DISTINCT FROM OLD.books
     OR NEW.found_at IS DISTINCT FROM OLD.found_at THEN
    RAISE EXCEPTION 'EDGE: value bet % is immutable', OLD.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER value_bets_freeze BEFORE UPDATE ON value_bets
  FOR EACH ROW EXECUTE FUNCTION edge_freeze_value_bet();
--> statement-breakpoint
CREATE TRIGGER value_bets_no_delete BEFORE DELETE ON value_bets
  FOR EACH ROW EXECUTE FUNCTION edge_no_delete();
