import type { Sport } from "@/lib/domain";
import { hashString, rng } from "../../engine/math";

/**
 * The DEMO world: fictional leagues, teams and players with hidden "true"
 * strengths. Names and countries are invented on purpose so nothing here can
 * be mistaken for a real fixture or a real recommendation.
 */

export interface DemoTeam {
  id: string;
  name: string;
  /** Hidden true quality 0..1 split into attack/defence components. */
  att: number;
  def: number;
  /** Per-team constant style factor (pace, variance) 0..1. */
  style: number;
}

export interface DemoLeague {
  id: string;
  sport: Sport;
  name: string;
  country: string;
  tier: number;
  isFriendly: boolean;
  perDay: number;
  leagueAvg: number | null;
  bestOf: 3 | 5 | null;
  surface: "hard" | "clay" | "grass" | "indoor" | null;
  outdoor: boolean;
  teams: DemoTeam[];
}

const SYL_A = ["Val", "Kor", "Mar", "Bel", "Tor", "Sal", "Dun", "Rav", "Lin", "Ost", "Pra", "Hal", "Nor", "Var", "Kel", "Bran", "Ald", "Mir", "Zel", "Tav", "Grev", "Sorn", "Elm", "Rud", "Cas", "Fen", "Lor", "Mav", "Quen", "Wes"];
const SYL_B = ["ova", "heim", "mont", "ford", "berg", "ica", "ard", "wick", "dal", "owo", "ena", "stad", "ton", "via", "grad", "mere", "holt", "aro", "esk", "lyn"];
const FIRST = ["A.", "B.", "C.", "D.", "E.", "F.", "G.", "H.", "I.", "J.", "K.", "L.", "M.", "N.", "O.", "P.", "R.", "S.", "T.", "V."];
const SUR_A = ["Kest", "Vald", "Ostr", "Morv", "Calv", "Dren", "Fal", "Hask", "Ivar", "Jarn", "Lusk", "Nerv", "Peld", "Quin", "Rask", "Selv", "Torv", "Ulm", "Wend", "Zarn"];
const SUR_B = ["rin", "ero", "any", "ik", "essa", "ova", "en", "ard", "ius", "ow", "ski", "elli", "son", "ac", "ane"];

const SUFFIX: Record<Sport, string[]> = {
  football: ["FC", "United", "Athletic", "SK", "Sporting", "Rovers", "AFC"],
  basketball: ["Hawks", "Titans", "Comets", "Royals", "Knights", "BC"],
  tennis: [],
  volleyball: ["VC", "Volley", "Spike", "Sokoły"],
  hockey: ["HC", "Wolves", "Lynx", "Ice", "Bears"],
  handball: ["HB", "Handball", "Wiking"],
  baseball: ["Pilots", "Miners", "Herons", "Owls"],
  rugby: ["RFC", "Warriors", "Rams"],
  cricket: ["XI", "Strikers", "Kings"],
  table_tennis: [],
  badminton: [],
};

const COUNTRIES = ["Nordia", "Merova", "Valdera", "Ostravia", "Kaltia", "Brennia", "Solvara", "Ilmar"];

interface LeagueSpec {
  sport: Sport;
  name: string;
  tier: number;
  teams: number;
  perDay: number;
  leagueAvg: number | null;
  bestOf?: 3 | 5;
  surface?: DemoLeague["surface"];
  outdoor?: boolean;
  friendly?: boolean;
  individual?: boolean;
}

const SPECS: LeagueSpec[] = [
  { sport: "football", name: "Premier Division", tier: 1, teams: 18, perDay: 7, leagueAvg: 1.4, outdoor: true },
  { sport: "football", name: "Liga Merova", tier: 1, teams: 18, perDay: 7, leagueAvg: 1.32, outdoor: true },
  { sport: "football", name: "Serie Valdera", tier: 1, teams: 18, perDay: 6, leagueAvg: 1.28, outdoor: true },
  { sport: "football", name: "Druga liga Ostravii", tier: 2, teams: 16, perDay: 6, leagueAvg: 1.38, outdoor: true },
  { sport: "football", name: "Kaltia Championship", tier: 2, teams: 20, perDay: 7, leagueAvg: 1.45, outdoor: true },
  { sport: "football", name: "Regionalliga Brennia", tier: 3, teams: 16, perDay: 5, leagueAvg: 1.55, outdoor: true },
  { sport: "football", name: "Mecze towarzyskie", tier: 4, teams: 12, perDay: 3, leagueAvg: 1.5, outdoor: true, friendly: true },
  { sport: "basketball", name: "Continental Basketball League", tier: 1, teams: 18, perDay: 6, leagueAvg: null },
  { sport: "basketball", name: "Liga Koszykówki Merova", tier: 2, teams: 14, perDay: 5, leagueAvg: null },
  { sport: "tennis", name: "Valdera Open (hard)", tier: 1, teams: 32, perDay: 8, leagueAvg: null, bestOf: 3, surface: "hard", individual: true },
  { sport: "tennis", name: "Challenger Solvara (clay)", tier: 2, teams: 32, perDay: 8, leagueAvg: null, bestOf: 3, surface: "clay", individual: true },
  { sport: "tennis", name: "WTA-style Ilmar Indoor", tier: 1, teams: 32, perDay: 6, leagueAvg: null, bestOf: 3, surface: "indoor", individual: true },
  { sport: "volleyball", name: "Superliga Nordia", tier: 1, teams: 14, perDay: 5, leagueAvg: null },
  { sport: "volleyball", name: "Volley League Kaltia", tier: 2, teams: 12, perDay: 4, leagueAvg: null },
  { sport: "hockey", name: "Nordic Hockey League", tier: 1, teams: 16, perDay: 7, leagueAvg: 3.0 },
  { sport: "hockey", name: "Ekstraliga Brennia", tier: 2, teams: 12, perDay: 5, leagueAvg: 3.1 },
  { sport: "handball", name: "Handball Bundesliga Merova", tier: 1, teams: 16, perDay: 5, leagueAvg: 28.5 },
  { sport: "handball", name: "Superliga Ostravii", tier: 2, teams: 12, perDay: 3, leagueAvg: 27.5 },
  { sport: "baseball", name: "Pacific Ilmar League", tier: 1, teams: 14, perDay: 6, leagueAvg: 4.4, outdoor: true },
  { sport: "rugby", name: "Rugby Championship Solvara", tier: 1, teams: 12, perDay: 4, leagueAvg: 25, outdoor: true },
  { sport: "cricket", name: "T20 Valdera Cup", tier: 1, teams: 10, perDay: 2, leagueAvg: null, outdoor: true },
  { sport: "table_tennis", name: "TT Pro Series Kaltia", tier: 2, teams: 24, perDay: 9, leagueAvg: null, bestOf: 5, individual: true },
  { sport: "badminton", name: "Badminton Open Nordia", tier: 1, teams: 24, perDay: 6, leagueAvg: null, bestOf: 3, individual: true },
];

function teamName(sport: Sport, r: () => number, individual: boolean, used: Set<string>) {
  for (let i = 0; i < 50; i++) {
    const name = individual
      ? `${FIRST[Math.floor(r() * FIRST.length)]} ${SUR_A[Math.floor(r() * SUR_A.length)]}${SUR_B[Math.floor(r() * SUR_B.length)]}`
      : `${SYL_A[Math.floor(r() * SYL_A.length)]}${SYL_B[Math.floor(r() * SYL_B.length)]} ${SUFFIX[sport][Math.floor(r() * SUFFIX[sport].length)]}`;
    if (!used.has(name)) {
      used.add(name);
      return name;
    }
  }
  return `Team ${used.size + 1}`;
}

let cache: DemoLeague[] | null = null;

export function demoLeagues(): DemoLeague[] {
  if (cache) return cache;
  const used = new Set<string>();
  cache = SPECS.map((spec, li) => {
    const id = `demo-${spec.sport}-${li}`;
    const r = rng(hashString(id));
    const country = COUNTRIES[Math.floor(r() * COUNTRIES.length)];
    const teams: DemoTeam[] = Array.from({ length: spec.teams }, (_, ti) => {
      // Spread of quality: a few dominant sides, a long middle, a weak tail.
      const base = Math.pow(r(), 1.15);
      const tierShift = spec.tier >= 3 ? -0.05 : 0;
      return {
        id: `${id}-t${ti}`,
        name: teamName(spec.sport, r, Boolean(spec.individual), used),
        att: Math.min(1, Math.max(0, base + (r() - 0.5) * 0.25 + tierShift)),
        def: Math.min(1, Math.max(0, base + (r() - 0.5) * 0.25 + tierShift)),
        style: r(),
      };
    });
    return {
      id,
      sport: spec.sport,
      name: spec.name,
      country,
      tier: spec.tier,
      isFriendly: Boolean(spec.friendly),
      perDay: spec.perDay,
      leagueAvg: spec.leagueAvg,
      bestOf: spec.bestOf ?? null,
      surface: spec.surface ?? null,
      outdoor: Boolean(spec.outdoor),
      teams,
    };
  });
  return cache;
}

/** True season metrics implied by hidden quality (before observation noise). */
export function trueMetrics(sport: Sport, t: DemoTeam, leagueAvg: number | null): Record<string, number> {
  const s = (t.att + t.def) / 2;
  const a = t.att;
  const d = t.def;
  const st = t.style;
  switch (sport) {
    case "football": {
      const avg = leagueAvg ?? 1.35;
      const xgf = (0.6 + 1.05 * a) * (avg / 1.35);
      const xga = (1.95 - 1.05 * d) * (avg / 1.35);
      const shots = 8 + 8 * a + 2 * st;
      return {
        xg_for: xgf,
        xg_against: xga,
        xpts: 0.75 + 1.45 * s,
        big_chances: 0.9 + 2.1 * a,
        xa: xgf * 0.7,
        ppda: 15 - 6.5 * d - 2 * st,
        sca: 14 + 12 * a,
        shots,
        shots_on_target: shots * (0.32 + 0.08 * a),
        set_piece_xg: 0.14 + 0.22 * st,
        prog_passes: 24 + 32 * a,
        def_line_height: 35 + 11 * d,
        npxg_per_shot: 0.075 + 0.05 * a,
        home_ppg: 1.05 + 1.35 * s,
        away_ppg: 0.7 + 1.35 * s,
      };
    }
    case "basketball": {
      const ortg = 104 + 16 * a;
      const drtg = 121 - 16 * d;
      return {
        ortg,
        drtg,
        net_rtg: ortg - drtg,
        pace: 95 + 7 * st,
        efg: 0.48 + 0.08 * a,
        ts: 0.53 + 0.08 * a,
        tov_pct: 0.155 - 0.03 * s,
        reb_pct: 0.47 + 0.06 * d,
        fg2_pct: 0.49 + 0.08 * a,
        fg3_pct: 0.33 + 0.06 * a,
        top_usage: 0.24 + 0.09 * st,
        rotation_minutes_load: 29 + 6 * st,
      };
    }
    case "tennis": {
      const spw = 0.57 + 0.13 * a;
      const rpw = 0.31 + 0.11 * d;
      return {
        serve_points_won: spw,
        return_points_won: rpw,
        hold_pct: 0.62 + 0.3 * a,
        break_pct: 0.12 + 0.25 * d,
        first_serve_in: 0.57 + 0.09 * st,
        first_serve_won: 0.66 + 0.14 * a,
        second_serve_won: 0.46 + 0.1 * a,
        aces: 2 + 9 * st * a,
        double_faults: 1.4 + 2.8 * (1 - st),
        tiebreak_won: 0.38 + 0.26 * s,
        surface_win_pct: 0.33 + 0.42 * s,
      };
    }
    case "volleyball":
      return {
        points_won_pct: 0.46 + 0.08 * s,
        attack_eff: 0.37 + 0.13 * a,
        reception_pos: 0.41 + 0.13 * d,
        block_per_set: 1.5 + 1.3 * d,
        ace_per_set: 0.7 + 0.9 * st,
        serve_err_per_set: 2.6 - 0.9 * s,
        sets_ratio: 0.45 + 2.1 * s,
      };
    case "hockey":
      return {
        xgf60: 2.35 + 1.2 * a,
        xga60: 3.65 - 1.2 * d,
        gsax60: -0.3 + 0.6 * d * st,
        corsi: 0.44 + 0.12 * s,
        fenwick: 0.44 + 0.12 * s,
        hdcf: 0.42 + 0.16 * a,
        sv_pct: 0.892 + 0.028 * d,
        pp_pct: 0.14 + 0.13 * a,
        pk_pct: 0.74 + 0.11 * d,
      };
    case "handball":
      return {
        goals_for: 23.5 + 10 * a,
        goals_against: 33.5 - 10 * d,
        shot_eff: 0.54 + 0.13 * a,
        gk_save_pct: 0.26 + 0.1 * d,
        tech_faults: 12 - 4 * s,
        fastbreak_goals: 2.5 + 3 * st,
        pace: 51 + 8 * st,
      };
    case "baseball":
      return {
        runs_for: 3.4 + 2.1 * a,
        runs_against: 5.6 - 2.1 * d,
        bullpen_era: 4.9 - 1.5 * d,
        ops: 0.66 + 0.13 * a,
        woba: 0.29 + 0.06 * a,
        k_pct: 0.25 - 0.06 * a,
      };
    case "rugby":
      return {
        points_for: 15 + 19 * a,
        points_against: 36 - 19 * d,
        tries_for: 1.6 + 2.8 * a,
        tackle_success: 0.82 + 0.1 * d,
        lineout_won: 0.82 + 0.12 * st,
        scrum_won: 0.84 + 0.12 * s,
        penalties_conceded: 12 - 4 * s,
      };
    case "cricket":
      return {
        elo: 1350 + 360 * s,
        bat_avg: 22 + 14 * a,
        bowl_econ: 9.4 - 2 * d,
        strike_rate: 118 + 30 * a,
        toss_venue_win: 0.35 + 0.35 * s,
      };
    case "table_tennis":
      return {
        points_won_pct: 0.455 + 0.09 * s,
        games_won_pct: 0.3 + 0.45 * s,
        serve_points_won: 0.5 + 0.12 * a,
      };
    case "badminton":
      return {
        points_won_pct: 0.455 + 0.09 * s,
        games_won_pct: 0.3 + 0.45 * s,
        rally_win_long: 0.4 + 0.2 * d,
      };
  }
}
