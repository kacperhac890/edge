import type { Sport } from "./domain";

/**
 * Catalogue of discipline-specific advanced metrics. Each sport is judged on
 * its own vocabulary — the engine never applies football logic to tennis.
 * `better`: which direction is favourable for the team that owns the number.
 */
export interface MetricDef {
  key: string;
  label: string;
  short: string;
  fmt: "dec1" | "dec2" | "pct" | "int" | "signed1" | "signed2";
  better: "high" | "low";
  /** Used directly by the sport model (as opposed to display/context only). */
  model?: boolean;
}

const m = (
  key: string,
  label: string,
  short: string,
  fmt: MetricDef["fmt"],
  better: MetricDef["better"] = "high",
  model = false,
): MetricDef => ({ key, label, short, fmt, better, model });

export const SPORT_METRICS: Record<Sport, MetricDef[]> = {
  football: [
    m("xg_for", "Expected goals (xG) / mecz", "xG", "dec2", "high", true),
    m("xg_against", "Expected goals against (xGA) / mecz", "xGA", "dec2", "low", true),
    m("xpts", "Expected points (xPts) / mecz", "xPts", "dec2"),
    m("big_chances", "Big chances / mecz", "Big ch.", "dec1"),
    m("xa", "Expected assists (xA) / mecz", "xA", "dec2"),
    m("ppda", "PPDA (pressing, niżej = intensywniej)", "PPDA", "dec1", "low"),
    m("sca", "Shot-creating actions / mecz", "SCA", "dec1"),
    m("shots", "Strzały / mecz", "Strzały", "dec1"),
    m("shots_on_target", "Strzały celne / mecz", "Celne", "dec1"),
    m("set_piece_xg", "xG ze stałych fragmentów / mecz", "SP xG", "dec2"),
    m("prog_passes", "Podania progresywne / mecz", "Prog.", "dec1"),
    m("def_line_height", "Wysokość pressingu (m od bramki)", "Linia", "dec1"),
    m("npxg_per_shot", "Jakość sytuacji (npxG / strzał)", "xG/strz.", "dec2"),
    m("home_ppg", "Punkty / mecz u siebie", "PPG dom", "dec2"),
    m("away_ppg", "Punkty / mecz na wyjeździe", "PPG wyj.", "dec2"),
    m("goals_for", "Gole zdobyte / mecz", "GF", "dec2"),
    m("goals_against", "Gole stracone / mecz", "GA", "dec2", "low"),
  ],
  basketball: [
    m("ortg", "Offensive Rating", "ORtg", "dec1", "high", true),
    m("drtg", "Defensive Rating", "DRtg", "dec1", "low", true),
    m("net_rtg", "Net Rating", "NetRtg", "signed1"),
    m("pace", "Pace (posiadania / mecz)", "Pace", "dec1", "high", true),
    m("efg", "Effective FG%", "eFG%", "pct"),
    m("ts", "True Shooting%", "TS%", "pct"),
    m("tov_pct", "Turnover%", "TOV%", "pct", "low"),
    m("reb_pct", "Rebound%", "REB%", "pct"),
    m("fg2_pct", "Skuteczność za 2", "2P%", "pct"),
    m("fg3_pct", "Skuteczność za 3", "3P%", "pct"),
    m("top_usage", "Usage rate lidera", "USG lid.", "pct"),
    m("rotation_minutes_load", "Obciążenie rotacji (min/mecz top-5)", "Min top5", "dec1", "low"),
    m("points_for", "Punkty zdobyte / mecz", "PF", "dec1"),
    m("points_against", "Punkty stracone / mecz", "PA", "dec1", "low"),
  ],
  tennis: [
    m("hold_pct", "Hold %", "Hold", "pct", "high"),
    m("break_pct", "Break %", "Break", "pct", "high"),
    m("first_serve_in", "First serve %", "1. serw.", "pct"),
    m("first_serve_won", "First serve points won", "1. wyg.", "pct"),
    m("second_serve_won", "Second serve points won", "2. wyg.", "pct"),
    m("serve_points_won", "Serve points won (nawierzchnia)", "SPW", "pct", "high", true),
    m("return_points_won", "Return points won (nawierzchnia)", "RPW", "pct", "high", true),
    m("aces", "Asy / mecz", "Asy", "dec1"),
    m("double_faults", "Podwójne błędy / mecz", "DF", "dec1", "low"),
    m("tiebreak_won", "Wygrane tie-breaki", "TB", "pct"),
    m("surface_win_pct", "Bilans na nawierzchni (12 mies.)", "Naw.", "pct"),
    m("load_sets_7d", "Rozegrane sety (7 dni)", "Sety 7d", "int", "low"),
    m("sets_won_pct", "Wygrane sety %", "Sety%", "pct"),
  ],
  hockey: [
    m("xgf60", "Expected goals for / 60", "xGF/60", "dec2", "high", true),
    m("xga60", "Expected goals against / 60", "xGA/60", "dec2", "low", true),
    m("corsi", "Corsi For %", "CF%", "pct"),
    m("fenwick", "Fenwick For %", "FF%", "pct"),
    m("hdcf", "High-danger chances for %", "HDCF%", "pct"),
    m("sv_pct", "Save % bramkarza", "SV%", "pct"),
    m("gsax60", "GSAx / 60 bramkarza", "GSAx", "signed2", "high", true),
    m("pp_pct", "Power play %", "PP%", "pct"),
    m("pk_pct", "Penalty kill %", "PK%", "pct"),
    m("goals_for", "Gole zdobyte / mecz", "GF", "dec2"),
    m("goals_against", "Gole stracone / mecz", "GA", "dec2", "low"),
  ],
  volleyball: [
    m("points_won_pct", "Wygrane punkty %", "Pkt%", "pct", "high", true),
    m("attack_eff", "Efektywność ataku", "Atak", "pct"),
    m("reception_pos", "Przyjęcie pozytywne", "Przyj.", "pct"),
    m("block_per_set", "Bloki / set", "Blok", "dec2"),
    m("ace_per_set", "Asy / set", "Asy", "dec2"),
    m("serve_err_per_set", "Błędy serwisowe / set", "Bł. serw.", "dec2", "low"),
    m("sets_ratio", "Stosunek setów", "Sety", "dec2"),
    m("sets_won_pct", "Wygrane sety %", "Sety%", "pct"),
  ],
  handball: [
    m("goals_for", "Bramki zdobyte / mecz", "GF", "dec1", "high", true),
    m("goals_against", "Bramki stracone / mecz", "GA", "dec1", "low", true),
    m("shot_eff", "Skuteczność rzutów", "Rzuty%", "pct"),
    m("gk_save_pct", "Obrony bramkarza %", "Obr.%", "pct"),
    m("tech_faults", "Błędy techniczne / mecz", "BT", "dec1", "low"),
    m("fastbreak_goals", "Bramki z kontry / mecz", "Kontry", "dec1"),
    m("pace", "Tempo (ataki / mecz)", "Tempo", "dec1", "high", true),
  ],
  baseball: [
    m("runs_for", "Runy zdobyte / mecz", "RF", "dec2", "high", true),
    m("runs_against", "Runy stracone / mecz", "RA", "dec2", "low", true),
    m("sp_fip", "FIP startującego miotacza", "SP FIP", "dec2", "low", true),
    m("bullpen_era", "ERA bullpenu", "BP ERA", "dec2", "low"),
    m("ops", "OPS drużyny", "OPS", "dec2"),
    m("woba", "wOBA", "wOBA", "dec2"),
    m("k_pct", "Strikeout% (pałkarze)", "K%", "pct", "low"),
  ],
  rugby: [
    m("points_for", "Punkty zdobyte / mecz", "PF", "dec1", "high", true),
    m("points_against", "Punkty stracone / mecz", "PA", "dec1", "low", true),
    m("tries_for", "Przyłożenia / mecz", "Try", "dec1"),
    m("tackle_success", "Skuteczność szarż", "Szarże", "pct"),
    m("lineout_won", "Wygrane auty", "Auty", "pct"),
    m("scrum_won", "Wygrane młyny", "Młyny", "pct"),
    m("penalties_conceded", "Karne przeciw / mecz", "Karne", "dec1", "low"),
  ],
  cricket: [
    m("elo", "Rating Elo (format)", "Elo", "int", "high", true),
    m("bat_avg", "Średnia odbijających (top 6)", "Bat avg", "dec1"),
    m("bowl_econ", "Ekonomia rzucających", "Econ", "dec2", "low"),
    m("strike_rate", "Strike rate", "SR", "dec1"),
    m("toss_venue_win", "Wygrane na tym obiekcie", "Obiekt", "pct"),
  ],
  table_tennis: [
    m("points_won_pct", "Wygrane punkty %", "Pkt%", "pct", "high", true),
    m("games_won_pct", "Wygrane gemy %", "Gemy%", "pct"),
    m("serve_points_won", "Punkty przy własnym serwisie", "Serw.", "pct"),
    m("load_matches_3d", "Mecze w ostatnich 3 dniach", "Obc. 3d", "int", "low"),
    m("sets_won_pct", "Wygrane sety %", "Sety%", "pct"),
  ],
  badminton: [
    m("points_won_pct", "Wygrane punkty %", "Pkt%", "pct", "high", true),
    m("games_won_pct", "Wygrane gemy %", "Gemy%", "pct"),
    m("rally_win_long", "Wygrane długie wymiany", "Dł. wym.", "pct"),
    m("load_matches_7d", "Mecze w ostatnich 7 dniach", "Obc. 7d", "int", "low"),
    m("sets_won_pct", "Wygrane sety %", "Sety%", "pct"),
  ],
};

export function metricDef(sport: Sport, key: string): MetricDef | undefined {
  return SPORT_METRICS[sport].find((d) => d.key === key);
}

export function formatMetric(def: Pick<MetricDef, "fmt">, v: number | null | undefined): string {
  if (v == null || Number.isNaN(v)) return "—";
  switch (def.fmt) {
    case "pct":
      return `${(v * 100).toFixed(1).replace(".", ",")}%`;
    case "int":
      return String(Math.round(v));
    case "dec1":
      return v.toFixed(1).replace(".", ",");
    case "dec2":
      return v.toFixed(2).replace(".", ",");
    case "signed1":
      return `${v > 0 ? "+" : ""}${v.toFixed(1).replace(".", ",")}`;
    case "signed2":
      return `${v > 0 ? "+" : ""}${v.toFixed(2).replace(".", ",")}`;
  }
}
