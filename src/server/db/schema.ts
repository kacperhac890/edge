import {
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const tsz = (name: string) => timestamp(name, { withTimezone: true, mode: "string" });

/**
 * One row per real-world event, keyed by a stable id derived from the
 * calendar source (`source:sport:sourceEventId`) — never by team names.
 */
export const events = pgTable(
  "events",
  {
    id: text("id").primaryKey(),
    slateDate: date("slate_date", { mode: "string" }).notNull(),
    sport: text("sport").notNull(),
    competitionId: text("competition_id").notNull(),
    competitionName: text("competition_name").notNull(),
    country: text("country"),
    tier: integer("tier"),
    isFriendly: boolean("is_friendly").notNull().default(false),
    homeId: text("home_id").notNull(),
    homeName: text("home_name").notNull(),
    awayId: text("away_id").notNull(),
    awayName: text("away_name").notNull(),
    startTime: tsz("start_time").notNull(),
    status: text("status").notNull(),
    source: text("source").notNull(),
    sourceEventId: text("source_event_id").notNull(),
    isDemo: boolean("is_demo").notNull().default(false),
    details: jsonb("details").$type<Record<string, unknown>>(),
    fetchedAt: tsz("fetched_at").notNull(),
  },
  (t) => [
    uniqueIndex("events_source_uq").on(t.source, t.sourceEventId),
    index("events_slate_idx").on(t.slateDate),
  ],
);

/** Cross-source identity: odds feeds use their own ids for the same event. */
export const eventMappings = pgTable(
  "event_mappings",
  {
    source: text("source").notNull(),
    externalId: text("external_id").notNull(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    matchScore: real("match_score").notNull(),
    /** odds | stats — what the link is used for. */
    kind: text("kind").notNull().default("odds"),
    /** How the link was decided (time delta, name similarities, orientation, country…). */
    evidence: jsonb("evidence"),
    createdAt: tsz("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.source, t.externalId] })],
);

/** Per run × provider bookkeeping for the data-sources monitor. */
export const providerRuns = pgTable(
  "provider_runs",
  {
    id: serial("id").primaryKey(),
    runId: integer("run_id")
      .notNull()
      .references(() => analysisRuns.id, { onDelete: "cascade" }),
    source: text("source").notNull(),
    role: text("role").notNull(),
    status: text("status").notNull(),
    sports: jsonb("sports").$type<string[]>().notNull(),
    competitions: jsonb("competitions").$type<string[]>().notNull(),
    eventsFetched: integer("events_fetched").notNull().default(0),
    matched: integer("matched").notNull().default(0),
    ambiguous: integer("ambiguous").notNull().default(0),
    notFound: integer("not_found").notNull().default(0),
    noData: integer("no_data").notNull().default(0),
    errors: integer("errors").notNull().default(0),
    rateLimited: integer("rate_limited").notNull().default(0),
    requests: integer("requests").notNull().default(0),
    cacheHits: integer("cache_hits").notNull().default(0),
    lastError: text("last_error"),
    ms: integer("ms").notNull().default(0),
    finishedAt: tsz("finished_at").notNull(),
  },
  (t) => [index("provider_runs_run_idx").on(t.runId), index("provider_runs_source_idx").on(t.source)],
);

/** Every odds observation we fetched — append-only history. */
export const oddsQuotes = pgTable(
  "odds_quotes",
  {
    id: serial("id").primaryKey(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    bookmaker: text("bookmaker").notNull(),
    market: text("market").notNull(),
    selection: text("selection").notNull(),
    line: doublePrecision("line"),
    price: doublePrecision("price").notNull(),
    available: boolean("available").notNull(),
    lastUpdate: tsz("last_update").notNull(),
    fetchedAt: tsz("fetched_at").notNull(),
    source: text("source").notNull(),
    sourceEventId: text("source_event_id"),
  },
  (t) => [index("odds_event_idx").on(t.eventId, t.fetchedAt)],
);

/** Normalised statistics/context bundle per event (see EventDossier). */
export const dossiers = pgTable("dossiers", {
  eventId: text("event_id")
    .primaryKey()
    .references(() => events.id, { onDelete: "cascade" }),
  sport: text("sport").notNull(),
  data: jsonb("data").notNull(),
  sources: jsonb("sources").$type<string[]>().notNull(),
  fetchedAt: tsz("fetched_at").notNull(),
});

export const analysisRuns = pgTable(
  "analysis_runs",
  {
    id: serial("id").primaryKey(),
    slateDate: date("slate_date", { mode: "string" }).notNull(),
    mode: text("mode").notNull(),
    trigger: text("trigger").notNull(),
    status: text("status").notNull(),
    asOf: tsz("as_of").notNull(),
    startedAt: tsz("started_at").notNull(),
    finishedAt: tsz("finished_at"),
    counts: jsonb("counts").$type<RunCounts>(),
    steps: jsonb("steps").$type<RunStep[]>().notNull(),
    settings: jsonb("settings").notNull(),
    error: text("error"),
  },
  (t) => [index("runs_slate_idx").on(t.slateDate, t.startedAt)],
);

export interface RunCounts {
  fetched: number;
  analysed: number;
  rejected: number;
  qualified: number;
  high: number;
  moderate: number;
  low: number;
  coupons: number;
  couponsNew: number;
}

export interface RunStep {
  key: string;
  label: string;
  status: "ok" | "warn" | "error" | "skipped";
  startedAt: string;
  ms: number;
  detail: string;
}

export const analyses = pgTable(
  "analyses",
  {
    id: serial("id").primaryKey(),
    runId: integer("run_id")
      .notNull()
      .references(() => analysisRuns.id, { onDelete: "cascade" }),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    stage: text("stage").notNull(),
    confidence: text("confidence").notNull(),
    rejectionCodes: jsonb("rejection_codes").$type<string[]>().notNull(),
    dataQuality: real("data_quality").notNull(),
    market: text("market"),
    selection: text("selection"),
    line: doublePrecision("line"),
    bookmaker: text("bookmaker"),
    price: doublePrecision("price"),
    modelProb: doublePrecision("model_prob"),
    marketProb: doublePrecision("market_prob"),
    blendedProb: doublePrecision("blended_prob"),
    ev: doublePrecision("ev"),
    detail: jsonb("detail").notNull(),
    narrative: jsonb("narrative"),
    narrativeSource: text("narrative_source"),
    createdAt: tsz("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("analyses_run_event_uq").on(t.runId, t.eventId),
    index("analyses_event_idx").on(t.eventId),
  ],
);

export const coupons = pgTable(
  "coupons",
  {
    id: serial("id").primaryKey(),
    slateDate: date("slate_date", { mode: "string" }).notNull(),
    number: integer("number").notNull(),
    runId: integer("run_id")
      .notNull()
      .references(() => analysisRuns.id),
    mode: text("mode").notNull(),
    bookmaker: text("bookmaker").notNull(),
    totalOdds: doublePrecision("total_odds").notNull(),
    legs: integer("legs").notNull(),
    combinedProb: doublePrecision("combined_prob").notNull(),
    summary: text("summary").notNull(),
    validation: jsonb("validation").notNull(),
    status: text("status").notNull().default("PENDING"),
    /** "standard" (legs 1.20–1.30, total 3–4) or "short" (2–3 legs at higher prices). */
    kind: text("kind").notNull().default("standard"),
    createdAt: tsz("created_at").notNull().defaultNow(),
    settledAt: tsz("settled_at"),
  },
  (t) => [uniqueIndex("coupons_slate_number_uq").on(t.slateDate, t.number)],
);

/**
 * A recommended leg. `(slate_date, event_id)` is UNIQUE: the database itself
 * guarantees an event can appear on at most one coupon per day.
 * Recommendation columns are frozen by a trigger (see drizzle/0001_*.sql).
 */
export const picks = pgTable(
  "picks",
  {
    id: serial("id").primaryKey(),
    couponId: integer("coupon_id")
      .notNull()
      .references(() => coupons.id),
    slateDate: date("slate_date", { mode: "string" }).notNull(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id),
    analysisId: integer("analysis_id")
      .notNull()
      .references(() => analyses.id),
    market: text("market").notNull(),
    selection: text("selection").notNull(),
    line: doublePrecision("line"),
    bookmaker: text("bookmaker").notNull(),
    price: doublePrecision("price").notNull(),
    modelProb: doublePrecision("model_prob").notNull(),
    blendedProb: doublePrecision("blended_prob").notNull(),
    confidence: text("confidence").notNull(),
    startTime: tsz("start_time").notNull(),
    recommendedAt: tsz("recommended_at").notNull(),
    result: text("result").notNull().default("PENDING"),
    finalScore: text("final_score"),
    settledAt: tsz("settled_at"),
  },
  (t) => [
    uniqueIndex("picks_slate_event_uq").on(t.slateDate, t.eventId),
    index("picks_coupon_idx").on(t.couponId),
  ],
);

/** Pre-start re-checks of price and lineups. Never alters the pick itself. */
export const pickChecks = pgTable(
  "pick_checks",
  {
    id: serial("id").primaryKey(),
    pickId: integer("pick_id")
      .notNull()
      .references(() => picks.id),
    checkedAt: tsz("checked_at").notNull(),
    priceNow: doublePrecision("price_now"),
    available: boolean("available").notNull(),
    lineupStatus: text("lineup_status").notNull(),
    alerts: jsonb("alerts").$type<string[]>().notNull(),
  },
  (t) => [index("pick_checks_pick_idx").on(t.pickId)],
);

export const apiCache = pgTable("api_cache", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  expiresAt: tsz("expires_at").notNull(),
});

export const sourceHealth = pgTable("source_health", {
  source: text("source").primaryKey(),
  lastOkAt: tsz("last_ok_at"),
  lastErrorAt: tsz("last_error_at"),
  lastError: text("last_error"),
  requestsDay: date("requests_day", { mode: "string" }),
  requestsToday: integer("requests_today").notNull().default(0),
  lastLatencyMs: integer("last_latency_ms"),
});

/**
 * Prices above the market's fair price, published as a trial without stakes.
 * Frozen like picks (migration 0004); only the settlement columns may change.
 */
export const valueBets = pgTable(
  "value_bets",
  {
    id: serial("id").primaryKey(),
    slateDate: date("slate_date", { mode: "string" }).notNull(),
    /** Run that found it; not a foreign key, so old runs can be trimmed. */
    runId: integer("run_id").notNull(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id),
    market: text("market").notNull(),
    selection: text("selection").notNull(),
    line: doublePrecision("line"),
    bookmaker: text("bookmaker").notNull(),
    price: doublePrecision("price").notNull(),
    fairProb: doublePrecision("fair_prob").notNull(),
    books: integer("books").notNull(),
    startTime: tsz("start_time").notNull(),
    foundAt: tsz("found_at").notNull(),
    result: text("result").notNull().default("PENDING"),
    finalScore: text("final_score"),
    /** Fair probability of the other bookmakers at kick-off; null when fewer than three priced it. */
    closingProb: doublePrecision("closing_prob"),
    settledAt: tsz("settled_at"),
  },
  (t) => [uniqueIndex("value_bets_event_uq").on(t.eventId)],
);

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: tsz("updated_at").notNull().defaultNow(),
});
