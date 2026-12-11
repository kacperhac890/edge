-- Recommendations are history. Once a pick or coupon is published, the
-- recommendation itself (what, where, at what price, with what estimate)
-- cannot be rewritten — only settlement columns may change.
CREATE OR REPLACE FUNCTION edge_freeze_pick() RETURNS trigger AS $$
BEGIN
  IF NEW.coupon_id IS DISTINCT FROM OLD.coupon_id
     OR NEW.slate_date IS DISTINCT FROM OLD.slate_date
     OR NEW.event_id IS DISTINCT FROM OLD.event_id
     OR NEW.analysis_id IS DISTINCT FROM OLD.analysis_id
     OR NEW.market IS DISTINCT FROM OLD.market
     OR NEW.selection IS DISTINCT FROM OLD.selection
     OR NEW.line IS DISTINCT FROM OLD.line
     OR NEW.bookmaker IS DISTINCT FROM OLD.bookmaker
     OR NEW.price IS DISTINCT FROM OLD.price
     OR NEW.model_prob IS DISTINCT FROM OLD.model_prob
     OR NEW.blended_prob IS DISTINCT FROM OLD.blended_prob
     OR NEW.confidence IS DISTINCT FROM OLD.confidence
     OR NEW.recommended_at IS DISTINCT FROM OLD.recommended_at THEN
    RAISE EXCEPTION 'EDGE: historical recommendation % is immutable', OLD.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER picks_freeze BEFORE UPDATE ON picks
  FOR EACH ROW EXECUTE FUNCTION edge_freeze_pick();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION edge_freeze_coupon() RETURNS trigger AS $$
BEGIN
  IF NEW.slate_date IS DISTINCT FROM OLD.slate_date
     OR NEW.number IS DISTINCT FROM OLD.number
     OR NEW.run_id IS DISTINCT FROM OLD.run_id
     OR NEW.bookmaker IS DISTINCT FROM OLD.bookmaker
     OR NEW.total_odds IS DISTINCT FROM OLD.total_odds
     OR NEW.legs IS DISTINCT FROM OLD.legs
     OR NEW.combined_prob IS DISTINCT FROM OLD.combined_prob
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'EDGE: historical coupon % is immutable', OLD.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER coupons_freeze BEFORE UPDATE ON coupons
  FOR EACH ROW EXECUTE FUNCTION edge_freeze_coupon();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION edge_no_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'EDGE: published recommendations cannot be deleted';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER picks_no_delete BEFORE DELETE ON picks
  FOR EACH ROW EXECUTE FUNCTION edge_no_delete();
--> statement-breakpoint
CREATE TRIGGER coupons_no_delete BEFORE DELETE ON coupons
  FOR EACH ROW EXECUTE FUNCTION edge_no_delete();
