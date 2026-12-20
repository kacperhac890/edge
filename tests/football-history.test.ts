import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/lib/settings-schema";
import { parseCsv, picksFromRows, priceConfirmed, replayCoupons, summarise } from "@/server/backtest/football-history";

const HEAD = "Div,Date,HomeTeam,AwayTeam,FTHG,FTAG,B365H,B365D,B365A,AvgH,AvgD,AvgA,B365>2.5,B365<2.5,Avg>2.5,Avg<2.5,AvgCH,AvgCD,AvgCA";
const row = (div: string, n: number, score: string) => `${div},13/12/2026,H${n},A${n},${score},1.75,3.8,4.6,1.72,3.7,4.5,1.9,1.9,1.88,1.9,1.7,3.8,4.7`;

describe("football-data.co.uk history", () => {
  it("reads BOM, short dates and trailing empty columns, and grades both markets", () => {
    const p = picksFromRows(parseCsv(`\uFEFF${HEAD},,\r\n${row("E0", 1, "2,0")},,\r\n,,,,\r\n`));
    expect(p).toHaveLength(5);
    expect(p.filter((x) => x.won).map((x) => x.selection)).toEqual(["home", "under"]);
    expect(p.slice(0, 3).reduce((a, x) => a + x.prob, 0)).toBeCloseTo(1, 6);
    expect(p[0].closingProb).toBeGreaterThan(p[0].prob);
    expect(p[3].closingProb).toBeNull();
    expect(picksFromRows(parseCsv(`${HEAD}\n${row("E0", 1, "2,0").replace("13/12/2026", "13/12/19")}`))[0].day).toBe("2019-12-13");
  });

  it("skips rows without a result or with incomplete odds", () => {
    expect(picksFromRows(parseCsv(`${HEAD}\n${row("E0", 1, ",")}`))).toEqual([]);
    expect(picksFromRows(parseCsv(`${HEAD}\n${row("E0", 1, "1,1").replace(",3.8,4.6,", ",,4.6,")}`)).every((x) => x.market === "total")).toBe(true);
  });

  it("replays coupons with the app's own builder", () => {
    const rows = ["E0", "D1", "I1", "SP1"].flatMap((d, i) => [1, 2].map((n) => row(d, i * 10 + n, "2,0")));
    const picks = picksFromRows(parseCsv([HEAD, ...rows].join("\n")));
    expect(priceConfirmed(picks[0])).toBe(true);
    const c = replayCoupons(picks, DEFAULT_SETTINGS);
    expect(c).toHaveLength(2);
    expect(c[0]).toMatchObject({ legs: 4, won: true, odds: 9.38 });
  });

  it("summarises profit, error and the longest losing run", () => {
    const s = summarise([true, false, false, true].map((won) => ({ odds: 3, prob: 0.5, won })));
    expect(s).toMatchObject({ n: 4, hitRate: 0.5, roi: 0.5, longestLosingRun: 2 });
    expect(summarise([]).n).toBe(0);
  });
});
