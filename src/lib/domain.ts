/**
 * Domain vocabulary shared by server and client. Pure data — no secrets,
 * no server imports.
 */

export const SPORTS = [
  "football",
  "basketball",
  "tennis",
  "volleyball",
  "hockey",
  "handball",
  "baseball",
  "rugby",
  "cricket",
  "table_tennis",
  "badminton",
] as const;
export type Sport = (typeof SPORTS)[number];

export const SPORT_LABEL: Record<Sport, string> = {
  football: "Piłka nożna",
  basketball: "Koszykówka",
  tennis: "Tenis",
  volleyball: "Siatkówka",
  hockey: "Hokej",
  handball: "Piłka ręczna",
  baseball: "Baseball",
  rugby: "Rugby",
  cricket: "Krykiet",
  table_tennis: "Tenis stołowy",
  badminton: "Badminton",
};

export const BOOKMAKERS = [
  "sts",
  "superbet",
  "betclic",
  "fortuna",
  "betfan",
  "forbet",
  "lvbet",
  "etoto",
  "fuksiarz",
] as const;
export type Bookmaker = (typeof BOOKMAKERS)[number];

export const BOOKMAKER_LABEL: Record<Bookmaker, string> = {
  sts: "STS",
  superbet: "Superbet",
  betclic: "Betclic",
  fortuna: "Fortuna",
  betfan: "Betfan",
  forbet: "forBET",
  lvbet: "LV BET",
  etoto: "ETOTO",
  fuksiarz: "Fuksiarz",
};

/**
 * Markets the engine can price. `line` carries totals / handicaps.
 * Selections are always from the perspective of the listed participant.
 */
export const MARKETS = [
  "match_winner", // 1X2 (sports with draws) or moneyline incl. OT/tiebreak (2-way)
  "double_chance",
  "draw_no_bet",
  "total", // over/under points/goals/games/sets
  "handicap",
  "btts",
  "win_a_set", // tennis/volleyball: participant wins at least one set
] as const;
export type Market = (typeof MARKETS)[number];

export const MARKET_LABEL: Record<Market, string> = {
  match_winner: "Zwycięzca",
  double_chance: "Podwójna szansa",
  draw_no_bet: "Zakład bez remisu",
  total: "Suma (powyżej/poniżej)",
  handicap: "Handicap",
  btts: "Obie drużyny strzelą",
  win_a_set: "Wygra co najmniej seta",
};

export type Selection =
  | "home"
  | "draw"
  | "away"
  | "home_draw"
  | "draw_away"
  | "home_away"
  | "over"
  | "under"
  | "yes"
  | "no";

export const CONFIDENCE = ["HIGH", "MODERATE", "LOW", "REJECTED"] as const;
export type Confidence = (typeof CONFIDENCE)[number];

export const CONFIDENCE_LABEL: Record<Confidence, string> = {
  HIGH: "High confidence",
  MODERATE: "Moderate confidence",
  LOW: "Low confidence",
  REJECTED: "Odrzucone",
};

export const RESULT = ["PENDING", "WIN", "LOSS", "VOID"] as const;
export type Result = (typeof RESULT)[number];

export type EventStatus = "scheduled" | "live" | "finished" | "postponed" | "cancelled";

/** Stage at which an analysed event stopped. */
export type Stage = "prefilter" | "risk" | "quality" | "selected";

/**
 * Stable rejection codes. The UI maps them to Polish copy; analytics group
 * on the code, never on free text.
 */
export const REJECTION_CODES = {
  NO_ODDS_IN_RANGE: "Brak kursu w przedziale u obsługiwanego bukmachera",
  ODDS_STALE: "Nie można zweryfikować aktualnego kursu",
  STARTS_TOO_SOON: "Zbyt mało czasu do rozpoczęcia",
  ALREADY_STARTED: "Wydarzenie rozpoczęte lub zakończone",
  INSUFFICIENT_STATS: "Niewystarczające dane do rekomendacji",
  DATA_MATCHING_ERROR: "Nie udało się jednoznacznie połączyć danych między dostawcami",
  NO_MODEL: "Brak modelu dla tej dyscypliny/rynku",
  LINEUP_UNCERTAIN: "Duża niepewność dotycząca składów",
  KEY_ABSENCES: "Nietypowa sytuacja kadrowa",
  FRIENDLY: "Mecz towarzyski — ryzyko rotacji",
  HIGH_VOLATILITY: "Duża zmienność wyników",
  MARKET_DISAGREEMENT: "Kurs nie odzwierciedla dostępnych informacji",
  NEGATIVE_VALUE: "Kurs zbyt niski względem oceny modelu",
  STALE_INFO: "Nieaktualne informacje",
  LOW_DATA_QUALITY: "Zbyt niska jakość danych",
  SPORT_DISABLED: "Dyscyplina wyłączona w ustawieniach",
} as const;
export type RejectionCode = keyof typeof REJECTION_CODES;

/** Formats a market+selection+line into Polish bet-slip copy. */
export function describePick(
  market: Market,
  selection: Selection,
  line: number | null | undefined,
  home: string,
  away: string,
  sport?: Sport,
): string {
  const unit = sport ? totalUnit(sport) : "";
  const side = selection === "home" ? home : selection === "away" ? away : "";
  switch (market) {
    case "match_winner":
      return selection === "draw" ? "Remis" : `${side} wygra`;
    case "double_chance":
      if (selection === "home_draw") return `${home} lub remis (1X)`;
      if (selection === "draw_away") return `Remis lub ${away} (X2)`;
      return `${home} lub ${away} (12)`;
    case "draw_no_bet":
      return `${side} — zakład bez remisu`;
    case "total":
      return `${selection === "over" ? "Powyżej" : "Poniżej"} ${fmtLine(line)}${unit ? ` ${unit}` : ""}`;
    case "handicap":
      // Racket sports and volleyball: handicaps are quoted in sets.
      return `${side} ${line != null && line > 0 ? "+" : ""}${fmtLine(line)}${sport === "tennis" ? " seta" : unit ? ` ${unit}` : ""}`;
    case "btts":
      return selection === "yes" ? "Obie drużyny strzelą — tak" : "Obie drużyny strzelą — nie";
    case "win_a_set":
      return `${side} wygra co najmniej seta`;
  }
}

function fmtLine(line: number | null | undefined) {
  if (line == null) return "";
  return line.toFixed(1).replace(".", ",");
}

export function totalUnit(sport: Sport): string {
  switch (sport) {
    case "football":
    case "hockey":
    case "handball":
      return "gola";
    case "basketball":
    case "rugby":
      return "pkt";
    case "tennis":
      return "gema";
    case "volleyball":
    case "table_tennis":
    case "badminton":
      return "seta";
    case "baseball":
      return "runa";
    case "cricket":
      return "runa";
  }
}

/** Polish gambling turnover tax (podatek od gier) applied to every stake. */
export const PL_STAKE_TAX = 0.12;
