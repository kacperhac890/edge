import type { Bookmaker, EventStatus, Market, Selection, Sport } from "@/lib/domain";

/**
 * Provider contracts. Each data vendor implements one or more of these
 * interfaces; the pipeline only ever sees the normalised shapes below, so a
 * new vendor is one adapter file plus one registry line.
 */

export interface ProviderInfo {
  id: string;
  name: string;
  kind: Array<"calendar" | "odds" | "stats" | "lineups" | "results">;
  sports: Sport[];
  bookmakers?: Bookmaker[];
  configured: boolean;
  demo: boolean;
  /** Reverse-engineered, not a published API: may break without notice. */
  unofficial?: boolean;
  docsUrl: string;
  envVar?: string;
  pricing: string;
  limits: string;
  notes: string;
}

export interface Provider {
  info: ProviderInfo;
  /** Cheap connectivity check used by the Sources view. */
  health?(): Promise<{ ok: boolean; detail: string }>;
}

export interface NormalizedEvent {
  source: string;
  sourceEventId: string;
  sport: Sport;
  competition: { id: string; name: string; country: string | null; tier: number | null; isFriendly: boolean };
  home: { id: string; name: string };
  away: { id: string; name: string };
  startTime: string;
  status: EventStatus;
  details?: Record<string, unknown>;
}

export interface CalendarProvider extends Provider {
  fetchEvents(date: string, sports: Sport[], asOf: Date): Promise<NormalizedEvent[]>;
}

export interface OddsQuoteInput {
  bookmaker: Bookmaker;
  market: Market;
  selection: Selection;
  line: number | null;
  price: number;
  available: boolean;
  lastUpdate: string;
}

export interface OddsEvent {
  source: string;
  sourceEventId: string;
  sport: Sport;
  league: string;
  home: string;
  away: string;
  startTime: string;
  quotes: OddsQuoteInput[];
}

export interface OddsProvider extends Provider {
  fetchOdds(date: string, sports: Sport[], asOf: Date): Promise<OddsEvent[]>;
  /** Targeted refresh for the pre-start re-check. */
  fetchEventOdds?(sourceEventId: string, asOf: Date): Promise<OddsEvent | null>;
}

/** ───────────── Dossier: everything the analytical engine may use ───────────── */

export interface RecentMatch {
  date: string;
  opponent: string;
  opponentId?: string;
  /** Opponent strength on 0..1 (league-relative rating); null if unknown. */
  opponentStrength: number | null;
  home: boolean;
  scored: number;
  conceded: number;
  /** Sport-specific per-match metrics (e.g. xg_for for football). */
  metrics?: Record<string, number>;
  /** For racket sports: minutes or sets played, used for load. */
  load?: number;
}

export interface Absence {
  player: string;
  role: string;
  /** Share of team output this player represents (0..1). */
  importance: number;
  reason: "injury" | "suspension" | "illness" | "other";
  status: "out" | "doubtful";
  confirmed: boolean;
  source: string;
}

export interface SideDossier {
  /** Last 5–10 matches, newest first. */
  recent: RecentMatch[];
  /** Season-level advanced metrics, keys from SPORT_METRICS. */
  metrics: Record<string, number>;
  /** Sample size behind `metrics` (matches). */
  sample: number;
  rating: number | null;
  /** null = no information available (≠ empty list = confirmed none). */
  absences: Absence[] | null;
  restDays: number | null;
  matchesLast14d: number | null;
  standing: { position: number; of: number; points: number; played: number } | null;
}

export interface H2HMatch {
  date: string;
  homeName: string;
  homeScore: number;
  awayScore: number;
  /** true when the current home side was home in that match */
  sameVenue: boolean;
  /** winner from the current event's perspective */
  winner: "home" | "away" | "draw";
}

export interface EventDossier {
  sport: Sport;
  home: SideDossier;
  away: SideDossier;
  h2h: H2HMatch[] | null;
  lineups: { status: "confirmed" | "predicted" | "unknown"; updatedAt: string | null };
  context: {
    neutralVenue: boolean;
    importance: "high" | "normal" | "low" | "unknown";
    stage: string | null;
    surface: "hard" | "clay" | "grass" | "indoor" | null;
    bestOf: 3 | 5 | 7 | null;
    weather: { condition: string; windKmh: number; precipitationMm: number } | null;
    /** League-level scoring baseline for the sport (goals/points per team per match). */
    leagueAvg: number | null;
    format: string | null;
  };
  /** Source ids that contributed, for transparency. */
  sources: string[];
  fetchedAt: string;
}

export interface StatsProvider extends Provider {
  fetchDossier(event: NormalizedEvent & { id: string }, asOf: Date): Promise<EventDossier | null>;
}

export interface FinalResult {
  status: "finished" | "cancelled" | "postponed" | "live" | "scheduled";
  home: number;
  away: number;
  /** Sport-specific detail used by settlement (periods, sets, OT flag...). */
  detail: {
    afterRegulation?: { home: number; away: number };
    sets?: Array<{ home: number; away: number }>;
    totalGames?: number;
    retired?: boolean;
  };
  label: string;
}

export interface ResultsProvider extends Provider {
  fetchResult(event: NormalizedEvent & { id: string }, asOf: Date): Promise<FinalResult | null>;
}
