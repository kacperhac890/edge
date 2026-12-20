/**
 * CLI: check the current price rule and coupon profiles on football-data.co.uk.
 *   npm run backtest:football              → seasons from 2019/20
 *   npm run backtest:football -- 2023      → seasons from 2023/24
 * Files are cached in .data/football-data; only the running season is refreshed.
 */
import fs from "node:fs";
import path from "node:path";
import { DEFAULT_SETTINGS, shortProfile } from "../src/lib/settings-schema";
import { parseCsv, picksFromRows, priceConfirmed, replayCoupons, summarise, type HistoricPick, type Summary } from "../src/server/backtest/football-history";

const LEAGUES = "E0 E1 E2 E3 EC SC0 SC1 SC2 SC3 D1 D2 I1 I2 SP1 SP2 F1 F2 N1 B1 P1 T1 G1".split(" ");
/** First season with both the market average and closing odds in one format. */
const FIRST = 2019;
const DIR = path.join(process.cwd(), ".data", "football-data");

async function load(season: number, league: string, current: boolean): Promise<string | null> {
  const code = `${String(season).slice(2)}${String(season + 1).slice(2)}`;
  const file = path.join(DIR, `${code}-${league}.csv`);
  const age = fs.existsSync(file) ? Date.now() - fs.statSync(file).mtimeMs : Infinity;
  if (age < (current ? 86_400_000 : Infinity)) return fs.readFileSync(file, "utf8");
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`https://www.football-data.co.uk/mmz4281/${code}/${league}.csv`, { signal: AbortSignal.timeout(30_000) }).catch(() => null);
    const text = res?.ok ? await res.text() : null;
    if (text?.replace(/^\uFEFF/, "").startsWith("Div,")) {
      fs.writeFileSync(file, text);
      return text;
    }
    if (res?.status === 404) return null;
    await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
  }
  return null;
}

const pct = (x: number, sign = false) => `${sign && x >= 0 ? "+" : ""}${(x * 100).toFixed(1)}%`;
const line = (name: string, s: Summary) =>
  console.log(
    `${name.padEnd(44)} ${String(s.n).padStart(6)}  traf. ${pct(s.hitRate).padStart(6)}  szac. ${pct(s.expected).padStart(6)}  kurs ${s.avgOdds.toFixed(2)}  zwrot ${pct(s.roi, true).padStart(7)} ±${pct(1.96 * s.se)}  seria przegranych ${s.longestLosingRun}`,
  );

async function main() {
  const now = new Date();
  const last = now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  const from = Math.max(FIRST, Number(process.argv[2]) || FIRST);
  fs.mkdirSync(DIR, { recursive: true });
  const jobs = Array.from({ length: last - from + 1 }, (_, i) => from + i).flatMap((s) => LEAGUES.map((l) => [s, l] as const));
  const picks: HistoricPick[] = [];
  const missing: string[] = [];
  const total = jobs.length;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let j = jobs.shift(); j; j = jobs.shift()) {
        const text = await load(j[0], j[1], j[0] === last);
        if (text) picks.push(...picksFromRows(parseCsv(text)));
        else missing.push(`${j[0]}/${j[1]}`);
      }
    }),
  );
  if (!picks.length) throw new Error("football-data.co.uk nie zwróciło żadnych danych");
  picks.sort((a, b) => a.day.localeCompare(b.day) || a.matchId.localeCompare(b.matchId) || a.market.localeCompare(b.market));
  console.log(`Pliki ${total - missing.length}/${total}${missing.length ? ` (brak: ${missing.join(", ")})` : ""} · mecze ${new Set(picks.map((p) => p.matchId)).size} · ${picks[0].day} – ${picks[picks.length - 1].day}`);

  const s = DEFAULT_SETTINGS;
  const bet = (p: HistoricPick) => ({ odds: p.price, prob: p.prob, won: p.won });
  const window = picks.filter((p) => p.price >= s.legOddsMin && p.price <= s.legOddsMax);
  const ok = window.filter(priceConfirmed);
  console.log("\nPojedyncze typy w przedziale AKO");
  line("bez kontroli kursu", summarise(window.map(bet)));
  line("po kontroli kursu", summarise(ok.map(bet)));
  const closed = ok.filter((p) => p.closingProb != null);
  if (closed.length) console.log(`  wartość wg kursów tuż przed meczem: ${pct(closed.reduce((a, p) => a + p.price * p.closingProb! - 1, 0) / closed.length, true)} (mniej zależna od szczęścia niż zwrot)`);
  console.log("\nKupony zbudowane przez generator EDGE");
  line(`AKO ${s.maxLegs} × ${s.legOddsMin}–${s.legOddsMax}, ${s.couponOddsMin}–${s.couponOddsMax}`, summarise(replayCoupons(picks, s)));
  const sh = shortProfile(s);
  line(`krótkie ${sh.minLegs}–${sh.maxLegs} × ${sh.legOddsMin}–${sh.legOddsMax}, ${sh.couponOddsMin}–${sh.couponOddsMax}`, summarise(replayCoupons(picks, sh)));
  console.log("\nTylko piłka nożna, kursy Bet365 zamiast Betclic, bez podatku. Wynik historyczny nie gwarantuje przyszłego.");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
