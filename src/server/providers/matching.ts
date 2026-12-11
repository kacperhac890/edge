import { normName } from "./names";

/**
 * Central cross-provider event identity. Every link between our event (from
 * the calendar source) and another provider's event goes through here, for
 * odds and for statistics alike. A link needs several independent criteria to
 * agree — kick-off time, BOTH participants, team-type markers (women / youth /
 * reserves) and, where known, the country — and is refused when two
 * candidates are about equally plausible. Every decision carries its evidence.
 */

export interface MatchSubject {
  home: string;
  away: string;
  startTime: string;
  competition?: string | null;
  /** ISO-3166 alpha-2 (Betclic) or an English country name (Flashscore). */
  country?: string | null;
  /** Individual sport (tennis, table tennis, badminton): single letters are initials, not markers. */
  individual?: boolean;
}

export interface MatchEvidence {
  timeDeltaMin: number;
  homeSim: number;
  awaySim: number;
  swapped: boolean;
  country: "match" | "mismatch" | "unknown";
  markers: "match" | "mismatch";
  runnerUp: number | null;
}

export type MatchDecision<T> =
  | { status: "matched"; candidate: T; confidence: number; evidence: MatchEvidence }
  | { status: "ambiguous"; candidates: Array<{ candidate: T; confidence: number }>; evidence: MatchEvidence }
  | { status: "not_found"; nearest: { candidate: T; confidence: number; evidence: MatchEvidence } | null };

// ───────────────────────────── names ─────────────────────────────

/** Polish exonyms and frequent alternative spellings → one canonical token. */
const TOKEN_ALIAS: Record<string, string> = {
  monachium: "munich",
  munchen: "munich",
  mediolan: "milan",
  milano: "milan",
  rzym: "roma",
  neapol: "napoli",
  turyn: "torino",
  genua: "genoa",
  wieden: "wien",
  vienna: "wien",
  praga: "praha",
  prague: "praha",
  lizbona: "lisbon",
  lisboa: "lisbon",
  belgrad: "belgrade",
  beograd: "belgrade",
  ateny: "athens",
  kopenhaga: "copenhagen",
  kobenhavn: "copenhagen",
  bruksela: "brussels",
  brussel: "brussels",
  bruxelles: "brussels",
  moskwa: "moscow",
  kijow: "kyiv",
  kiev: "kyiv",
  lwow: "lviv",
  sztokholm: "stockholm",
  nurnberg: "nuremberg",
  nuernberg: "nuremberg",
  koln: "cologne",
  koeln: "cologne",
  hanower: "hannover",
  saint: "st",
  sankt: "st",
  sporting: "sporting",
  athletic: "athletic",
  atletico: "atletico",
  internazionale: "inter",
  olympique: "olympique",
  utd: "united",
  sp: "sporting",
};

/** Polish country names (national teams) → English. */
const COUNTRY_PL: Record<string, string> = {
  polska: "poland",
  niemcy: "germany",
  francja: "france",
  hiszpania: "spain",
  wlochy: "italy",
  anglia: "england",
  szkocja: "scotland",
  walia: "wales",
  irlandia: "ireland",
  holandia: "netherlands",
  belgia: "belgium",
  portugalia: "portugal",
  czechy: "czech republic",
  slowacja: "slovakia",
  wegry: "hungary",
  austria: "austria",
  szwajcaria: "switzerland",
  szwecja: "sweden",
  norwegia: "norway",
  dania: "denmark",
  finlandia: "finland",
  chorwacja: "croatia",
  serbia: "serbia",
  slowenia: "slovenia",
  rumunia: "romania",
  bulgaria: "bulgaria",
  grecja: "greece",
  turcja: "turkey",
  ukraina: "ukraine",
  litwa: "lithuania",
  lotwa: "latvia",
  estonia: "estonia",
  brazylia: "brazil",
  argentyna: "argentina",
  meksyk: "mexico",
  japonia: "japan",
  chiny: "china",
  "korea poludniowa": "south korea",
  "stany zjednoczone": "usa",
  usa: "usa",
  kanada: "canada",
  australia: "australia",
};

const WOMEN_TEAM = /(?:^|\s)(?:k\.?|w|women|womens|kobiety|ladies|femenil|feminino|feminine)(?:\s|$)/i;
const WOMEN_COMPETITION = /\b(?:women|womens|kobiety|kobiet|ladies|wta|femenil|feminine|feminino)\b|(?:^|\s)k\.?$|\(w\)|\bitf\s*w(?:\d{2,3})?\b|\bw(?:15|25|35|40|50|60|75|80|100)\b/i;
const YOUTH = /\bu-?(\d{2})\b/i;
const RESERVE = /(?:\s(?:ii|b|2|reserves?|res\.?)$)|\bjong\b|\bbatavia\b/i;

export interface NameFeatures {
  women: boolean;
  youth: string | null;
  reserve: boolean;
}

export function nameFeatures(raw: string, kind: "team" | "person" | "competition" = "team"): NameFeatures {
  const s = raw.toLowerCase().replace(/\s+/g, " ").trim();
  if (kind === "competition") return { women: WOMEN_COMPETITION.test(s), youth: s.match(YOUTH)?.[1] ?? null, reserve: false };
  if (kind === "person") return { women: false, youth: null, reserve: false };
  const t = s.replace(/[()]/g, " ").replace(/\s+/g, " ");
  return { women: WOMEN_TEAM.test(` ${t} `) || /\(w\)/.test(s), youth: t.match(YOUTH)?.[1] ?? null, reserve: RESERVE.test(t) };
}

/** Canonical token list: diacritics, stop-words, markers and exonyms removed. */
export function canonicalTokens(raw: string): string[] {
  let s = raw.toLowerCase();
  s = s.replace(/\(\s*w\s*\)/g, " ").replace(/\bu-?\d{2}\b/g, " ");
  const MARK = ["k", "w", "women", "womens", "kobiety", "ii", "b", "reserves", "res", "fem", "feminino", "femenil"];
  // Founding years ("Iraklis 1908") are decoration, not identity.
  const toks = normName(s).split(" ").filter((t) => t && !MARK.includes(t) && !/^(18|19|20)\d\d$/.test(t));
  const country = COUNTRY_PL[toks.join(" ")];
  if (country) return country.split(" ");
  return toks.map((t) => TOKEN_ALIAS[t] ?? t);
}

/** Person names: "Sinner J." / "Jannik Sinner" / "J. Sinner" → surnames + initials. */
function personParts(tokens: string[]) {
  return {
    long: tokens.filter((t) => t.length >= 3),
    // "G.", "Ka.", "Kr." — Flashscore abbreviates first names to tell siblings apart.
    initials: tokens.filter((t) => t.length <= 2),
  };
}

function tokenSim(x: string[], y: string[], individual = false): number {
  if (!x.length || !y.length) return 0;
  const ja = x.join(" ");
  const jb = y.join(" ");
  if (ja === jb) return 1;
  if (ja.replace(/ /g, "") === jb.replace(/ /g, "")) return 0.97;
  const a = personParts(x);
  const b = personParts(y);
  // Surname + initial form on either side (tennis, table tennis, badminton).
  if ((a.initials.length || b.initials.length) && a.long.length && b.long.length) {
    const longA = new Set(a.long);
    const shared = b.long.filter((t) => longA.has(t));
    if (shared.length) {
      // First names or their abbreviations ("G.", "Ka.", "Kr."): one must be a prefix of the other.
      const restA = [...a.initials, ...a.long.filter((t) => !shared.includes(t))];
      const restB = [...b.initials, ...b.long.filter((t) => !shared.includes(t))];
      const agree = !restA.length || !restB.length || restA.some((p) => restB.some((q) => p.startsWith(q) || q.startsWith(p)));
      if (agree) return 0.92;
      if (individual) return 0.4; // same surname, different first name — siblings exist
    }
  }
  // Teams: single letters ("A&M", "D.") are abbreviation noise in a token comparison.
  const sa = [...new Set(individual ? x : x.filter((t) => t.length > 1))];
  const sb = [...new Set(individual ? y : y.filter((t) => t.length > 1))];
  if (!sa.length || !sb.length) return 0;
  // Share of one side's tokens found on the other (spelling variants and compounds tolerated).
  const covered = (p: string[], q: string[]) => {
    const pool = new Set([...q, ...q.slice(1).map((t, i) => q[i] + t)]);
    const hit = new Set<number>();
    p.forEach((t, i) => {
      if ([...pool].some((u) => tokenNear(t, u))) hit.add(i);
      if (i > 0 && pool.has(p[i - 1] + t)) hit.add(i).add(i - 1);
    });
    return hit.size / p.length;
  };
  const ca = covered(sa, sb);
  const cb = covered(sb, sa);
  const both = Math.min(ca, cb);
  if (both >= 1) return 0.95; // same tokens, different order or spelling
  // "Raków Częstochowa" vs "Rakow": all of the shorter name present → strong but not exact.
  const containment = Math.max(ca, cb);
  return Math.max(both, containment >= 1 ? 0.85 : containment * 0.75);
}

/**
 * Two tokens name the same thing: equal; a prefix of the other (≥4 letters:
 * "Gladbach"/"Gladb."); a declension of it (shared stem ≥ 70%: "Palangos"/
 * "Palanga"); or one edit apart in a long word (transliteration: "Inchon"/"Incheon").
 */
function tokenNear(a: string, b: string): boolean {
  if (a === b) return true;
  const m = Math.min(a.length, b.length);
  if (m < 4) return false;
  if (a.startsWith(b) || b.startsWith(a)) return true;
  let cp = 0;
  while (cp < m && a[cp] === b[cp]) cp++;
  if (cp >= 5 && cp >= 0.7 * m) return true;
  // Transliterations: one edit in a long word, two in a very long one ("Neftochimik"/"Neftohimic").
  if (Math.abs(a.length - b.length) > 2) return false;
  const d = editDistance(a, b);
  return (m >= 5 && d <= 1) || (m >= 8 && d <= 2);
}

function editDistance(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return d[b.length];
}

/** Similarity of two participant names; doubles ("A / B") compared pairwise. */
export function participantSimilarity(a: string, b: string, individual = false): number {
  const pa = a.split(/\s*\/\s*/);
  const pb = b.split(/\s*\/\s*/);
  const sim = (x: string, y: string) => tokenSim(canonicalTokens(x), canonicalTokens(y), individual || pa.length === 2);
  if (pa.length === 2 && pb.length === 2) {
    return Math.max(Math.min(sim(pa[0], pb[0]), sim(pa[1], pb[1])), Math.min(sim(pa[0], pb[1]), sim(pa[1], pb[0])));
  }
  if (pa.length !== pb.length) return 0;
  return sim(a, b);
}

// ───────────────────────────── countries ─────────────────────────────

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
const COUNTRY_ALIASES: Record<string, string[]> = {
  "united kingdom": ["england", "scotland", "wales", "northern ireland"],
  "united states": ["usa"],
  czechia: ["czech republic"],
  "south korea": ["korea republic", "south korea"],
  turkey: ["turkiye"],
};

function countryOf(c: string | null | undefined): string | null {
  if (!c) return null;
  const t = c.trim();
  if (/^[A-Z]{2}$/.test(t)) {
    try {
      return (regionNames.of(t) ?? "").toLowerCase() || null;
    } catch {
      return null;
    }
  }
  return normName(t) || null;
}

function countryAgreement(a?: string | null, b?: string | null): MatchEvidence["country"] {
  const x = countryOf(a);
  const y = countryOf(b);
  if (!x || !y || ["world", "europe", "international"].some((w) => x.includes(w) || y.includes(w))) return "unknown";
  if (x === y) return "match";
  const al = (k: string) => [k, ...(COUNTRY_ALIASES[k] ?? [])];
  if (al(x).includes(y) || al(y).includes(x)) return "match";
  return "mismatch";
}

// ───────────────────────────── decision ─────────────────────────────

function timeScore(deltaMin: number) {
  if (deltaMin <= 5) return 1;
  if (deltaMin <= 20) return 0.9;
  if (deltaMin <= 60) return 0.6;
  if (deltaMin <= 180) return 0.3; // rescheduled kick-off
  return 0;
}

const markersAgree = (a: NameFeatures, b: NameFeatures) => a.women === b.women && a.youth === b.youth && a.reserve === b.reserve;

function score(t: MatchSubject, c: MatchSubject): { confidence: number; evidence: MatchEvidence } | null {
  const delta = Math.abs(Date.parse(t.startTime) - Date.parse(c.startTime)) / 60000;
  const ts = timeScore(delta);
  if (ts === 0) return null;
  const kind = t.individual ? "person" : "team";
  const tf = [nameFeatures(t.home, kind), nameFeatures(t.away, kind), nameFeatures(`${t.competition ?? ""}`, "competition")];
  const country = countryAgreement(t.country, c.country);
  const evaluate = (home: string, away: string, swapped: boolean) => {
    const cf = [nameFeatures(home, kind), nameFeatures(away, kind), nameFeatures(`${c.competition ?? ""}`, "competition")];
    // Women's/youth/reserve markers may live in the team name or in the competition name.
    const merged = (f: NameFeatures[]) => ({ women: f.some((x) => x.women), youth: f.map((x) => x.youth).find(Boolean) ?? null, reserve: f[0].reserve || f[1].reserve });
    const markers = markersAgree(merged(tf), merged(cf)) ? "match" : "mismatch";
    const hs = participantSimilarity(t.home, home, t.individual);
    const as = participantSimilarity(t.away, away, t.individual);
    const lo = Math.min(hs, as);
    const hi = Math.max(hs, as);
    // Both names must agree; one weak name is tolerated only with an exact other name and a near-exact time.
    const namesOk = lo >= 0.55 || (lo >= 0.4 && hi >= 0.9 && delta <= 10);
    let conf = 0.5 * lo + 0.25 * ((hs + as) / 2) + 0.25 * ts;
    if (country === "match") conf += 0.04;
    if (country === "mismatch") conf -= 0.12;
    if (swapped) conf -= 0.1;
    if (markers === "mismatch") conf -= 0.5;
    return { ok: namesOk && markers === "match", confidence: Math.max(0, Math.min(1, conf)), evidence: { timeDeltaMin: Math.round(delta), homeSim: round(hs), awaySim: round(as), swapped, country, markers, runnerUp: null } as MatchEvidence };
  };
  const straight = evaluate(c.home, c.away, false);
  const swapped = evaluate(c.away, c.home, true);
  const best = straight.ok && (!swapped.ok || straight.confidence >= swapped.confidence) ? straight : swapped.ok ? swapped : straight.confidence >= swapped.confidence ? straight : swapped;
  return { confidence: best.ok ? best.confidence : Math.min(best.confidence, 0.49), evidence: best.evidence };
}

const round = (x: number) => Math.round(x * 100) / 100;

/** Minimum confidence for an automatic link. */
export const MATCH_THRESHOLD = 0.72;
/** A runner-up this close to the winner makes the link ambiguous. */
const AMBIGUITY_GAP = 0.06;

export function matchEvent<T extends MatchSubject>(target: MatchSubject, candidates: T[]): MatchDecision<T> {
  const scored = candidates
    .map((c) => ({ candidate: c, s: score(target, c) }))
    .filter((x): x is { candidate: T; s: NonNullable<ReturnType<typeof score>> } => x.s != null)
    .sort((a, b) => b.s.confidence - a.s.confidence);
  const top = scored[0];
  if (!top || top.s.confidence < MATCH_THRESHOLD) {
    return { status: "not_found", nearest: top && top.s.confidence >= 0.35 ? { candidate: top.candidate, confidence: round(top.s.confidence), evidence: top.s.evidence } : null };
  }
  const second = scored[1];
  const evidence = { ...top.s.evidence, runnerUp: second ? round(second.s.confidence) : null };
  if (second && second.s.confidence >= MATCH_THRESHOLD - 0.1 && top.s.confidence - second.s.confidence < AMBIGUITY_GAP) {
    return {
      status: "ambiguous",
      candidates: scored.slice(0, 3).map((x) => ({ candidate: x.candidate, confidence: round(x.s.confidence) })),
      evidence,
    };
  }
  return { status: "matched", candidate: top.candidate, confidence: round(top.s.confidence), evidence };
}
