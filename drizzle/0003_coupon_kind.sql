ALTER TABLE "coupons" ADD COLUMN "kind" text DEFAULT 'standard' NOT NULL;--> statement-breakpoint
-- The kind is part of the recommendation: frozen like the rest of the coupon.
CREATE OR REPLACE FUNCTION edge_freeze_coupon() RETURNS trigger AS $$
BEGIN
  IF NEW.slate_date IS DISTINCT FROM OLD.slate_date
     OR NEW.number IS DISTINCT FROM OLD.number
     OR NEW.run_id IS DISTINCT FROM OLD.run_id
     OR NEW.bookmaker IS DISTINCT FROM OLD.bookmaker
     OR NEW.total_odds IS DISTINCT FROM OLD.total_odds
     OR NEW.legs IS DISTINCT FROM OLD.legs
     OR NEW.combined_prob IS DISTINCT FROM OLD.combined_prob
     OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'EDGE: historical coupon % is immutable', OLD.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
