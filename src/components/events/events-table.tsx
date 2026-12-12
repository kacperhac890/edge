"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowDownUp, RotateCcw, Search } from "lucide-react";
import { BOOKMAKER_LABEL, BOOKMAKERS, describePick, REJECTION_CODES, SPORT_LABEL, SPORTS, type RejectionCode } from "@/lib/domain";
import { odds, pct } from "@/lib/format";
import { formatTime, warsawHour } from "@/lib/time";
import { eventHref, eventLinked } from "@/lib/links";
import type { SlateRow } from "@/server/queries";
import { SportIcon } from "../sport-icon";
import { ConfidenceBadge, cx, EmptyState } from "../ui";

type Status = "all" | "coupon" | "HIGH" | "MODERATE" | "LOW" | "REJECTED" | "none";
type TimeWin = "all" | "upcoming" | "morning" | "afternoon" | "evening";
type SortKey = "time" | "price" | "quality";

const STATUS_LABEL: Record<Status, string> = {
  all: "Wszystkie statusy",
  coupon: "Na kuponie",
  HIGH: "HIGH",
  MODERATE: "MODERATE",
  LOW: "LOW",
  REJECTED: "Odrzucone",
  none: "Bez analizy",
};
const TIME_LABEL: Record<TimeWin, string> = { all: "Cały dzień", upcoming: "Jeszcze nie rozpoczęte", morning: "Do 15:00", afternoon: "15:00–19:00", evening: "Od 19:00" };

type DataFilter = "all" | "READY" | "PARTIAL" | "INSUFFICIENT" | "MATCHING_ERROR";
const DATA_LABEL: Record<DataFilter, string> = {
  all: "Dane: wszystkie",
  READY: "Gotowe do analizy",
  PARTIAL: "Dane częściowe",
  INSUFFICIENT: "Niewystarczające dane",
  MATCHING_ERROR: "Błąd łączenia danych",
};

/** Rows drawn at a time: a busy day has 1000+ events, and drawing them all makes the page heavy. */
const PAGE = 60;

const init = { q: "", sport: "all", league: "all", time: "all" as TimeWin, oddsMin: "", oddsMax: "", bookmaker: "all", status: "all" as Status, data: "all" as DataFilter, quality: "0" };

export function EventsTable({ rows, now }: { rows: SlateRow[]; now: number }) {
  const [f, setF] = useState(init);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "time", dir: 1 });
  const [limit, setLimit] = useState(PAGE);
  const set = (k: keyof typeof init) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setF((p) => ({ ...p, [k]: e.target.value, ...(k === "sport" ? { league: "all" } : {}) }));
    setLimit(PAGE);
  };

  const sports = SPORTS.filter((s) => rows.some((r) => r.sport === s));
  const leagues = useMemo(
    () => [...new Map(rows.filter((r) => f.sport === "all" || r.sport === f.sport).map((r) => [r.competitionId, r.competition])).entries()].sort((a, b) => a[1].localeCompare(b[1], "pl")),
    [rows, f.sport],
  );

  const filtered = useMemo(() => {
    const min = f.oddsMin ? Number(f.oddsMin.replace(",", ".")) : null;
    const max = f.oddsMax ? Number(f.oddsMax.replace(",", ".")) : null;
    const q = f.q.trim().toLowerCase();
    const out = rows.filter((r) => {
      if (f.sport !== "all" && r.sport !== f.sport) return false;
      if (f.league !== "all" && r.competitionId !== f.league) return false;
      if (q && !`${r.home} ${r.away} ${r.competition}`.toLowerCase().includes(q)) return false;
      const h = warsawHour(r.startTime);
      if (f.time === "upcoming" && new Date(r.startTime).getTime() <= now) return false;
      if (f.time === "morning" && h >= 15) return false;
      if (f.time === "afternoon" && (h < 15 || h >= 19)) return false;
      if (f.time === "evening" && h < 19) return false;
      const price = r.analysis?.price ?? null;
      if ((min != null || max != null) && price == null) return false;
      if (min != null && price! < min) return false;
      if (max != null && price! > max) return false;
      if (f.bookmaker !== "all" && !r.bookmakers.includes(f.bookmaker as never)) return false;
      if (f.status === "coupon" && r.onCoupon == null) return false;
      if (f.status === "none" && r.analysis) return false;
      if (["HIGH", "MODERATE", "LOW", "REJECTED"].includes(f.status) && r.analysis?.confidence !== f.status) return false;
      if (f.data !== "all" && r.analysis?.dataStatus !== f.data) return false;
      if (Number(f.quality) > 0 && (r.analysis?.dataQuality ?? 0) < Number(f.quality) / 100) return false;
      return true;
    });
    const val = (r: SlateRow) => (sort.key === "time" ? new Date(r.startTime).getTime() : sort.key === "price" ? r.analysis?.price ?? 99 : r.analysis?.dataQuality ?? -1);
    return out.sort((a, b) => (val(a) - val(b)) * sort.dir);
  }, [rows, f, sort, now]);

  const dirty = JSON.stringify(f) !== JSON.stringify(init);
  const toggleSort = (key: SortKey) => {
    setSort((s) => ({ key, dir: s.key === key ? ((s.dir * -1) as 1 | -1) : key === "quality" ? -1 : 1 }));
    setLimit(PAGE);
  };
  const shown = filtered.slice(0, limit);

  return (
    <div className="space-y-4">
      <div className="card grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-4" role="search">
        <label className="relative sm:col-span-2 xl:col-span-4">
          <span className="sr-only">Szukaj drużyny lub ligi</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
          <input value={f.q} onChange={set("q")} placeholder="Drużyna, zawodnik, liga" className="field pl-9" />
        </label>
        <Select label="Dyscyplina" value={f.sport} onChange={set("sport")}>
          <option value="all">Wszystkie dyscypliny</option>
          {sports.map((s) => (
            <option key={s} value={s}>
              {SPORT_LABEL[s]}
            </option>
          ))}
        </Select>
        <Select label="Liga" value={f.league} onChange={set("league")}>
          <option value="all">Wszystkie ligi</option>
          {leagues.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </Select>
        <Select label="Godzina" value={f.time} onChange={set("time")}>
          {(Object.keys(TIME_LABEL) as TimeWin[]).map((k) => (
            <option key={k} value={k}>
              {TIME_LABEL[k]}
            </option>
          ))}
        </Select>
        <Select label="Status analizy" value={f.status} onChange={set("status")}>
          {(Object.keys(STATUS_LABEL) as Status[]).map((k) => (
            <option key={k} value={k}>
              {STATUS_LABEL[k]}
            </option>
          ))}
        </Select>
        <Select label="Stan danych" value={f.data} onChange={set("data")}>
          {(Object.keys(DATA_LABEL) as DataFilter[]).map((k) => (
            <option key={k} value={k}>
              {DATA_LABEL[k]}
            </option>
          ))}
        </Select>
        <Select label="Bukmacher" value={f.bookmaker} onChange={set("bookmaker")}>
          <option value="all">Wszyscy bukmacherzy</option>
          {BOOKMAKERS.map((b) => (
            <option key={b} value={b}>
              {BOOKMAKER_LABEL[b]}
            </option>
          ))}
        </Select>
        <div className="flex gap-2">
          <label className="flex-1">
            <span className="sr-only">Kurs od</span>
            <input inputMode="decimal" value={f.oddsMin} onChange={set("oddsMin")} placeholder="Kurs od" className="field" />
          </label>
          <label className="flex-1">
            <span className="sr-only">Kurs do</span>
            <input inputMode="decimal" value={f.oddsMax} onChange={set("oddsMax")} placeholder="do" className="field" />
          </label>
        </div>
        <Select label="Jakość danych" value={f.quality} onChange={set("quality")}>
          <option value="0">Dowolna jakość danych</option>
          <option value="60">Jakość ≥ 60%</option>
          <option value="72">Jakość ≥ 72%</option>
          <option value="85">Jakość ≥ 85%</option>
        </Select>
        <div className="flex items-center justify-between gap-3 sm:col-span-2 xl:col-span-1">
          <span className="text-[0.8rem] text-ink-3" aria-live="polite">
            {filtered.length} z {rows.length}
          </span>
          <button type="button" disabled={!dirty} onClick={() => setF(init)} className="press inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[0.8rem] text-ink-2 hover:bg-surface-2 disabled:opacity-40">
            <RotateCcw className="size-3.5" aria-hidden /> Wyczyść
          </button>
        </div>
      </div>

      {filtered.length ? (
        <div className="card overflow-hidden">
          <div className="hidden grid-cols-[64px_minmax(0,2.2fr)_minmax(0,2fr)_90px_90px_28px] items-center gap-4 border-b border-line px-5 py-3 text-[0.75rem] text-ink-3 md:grid">
            <SortBtn active={sort.key === "time"} onClick={() => toggleSort("time")}>
              Start
            </SortBtn>
            <span>Wydarzenie</span>
            <span>Wynik analizy</span>
            <SortBtn active={sort.key === "price"} onClick={() => toggleSort("price")} right>
              Kurs
            </SortBtn>
            <SortBtn active={sort.key === "quality"} onClick={() => toggleSort("quality")} right>
              Dane
            </SortBtn>
            <span />
          </div>
          <ul>
            {shown.map((r) => {
              const a = r.analysis;
              const started = new Date(r.startTime).getTime() <= now;
              // A static snapshot carries pages for analysed events only.
              const Row = eventLinked(a) ? Link : "div";
              return (
                <li key={r.id} className="border-b border-line/60 last:border-b-0">
                  <Row
                    href={Row === "div" ? undefined! : eventHref(r.id)}
                    prefetch={Row === "div" ? undefined : false}
                    className={cx("row-hover grid grid-cols-[52px_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 md:grid-cols-[64px_minmax(0,2.2fr)_minmax(0,2fr)_90px_90px_28px] md:gap-4 md:px-5", started && "opacity-70")}
                  >
                    <span className="num text-[0.85rem] text-ink-2">
                      {formatTime(r.startTime)}
                      {r.status === "finished" ? <span className="block text-[0.68rem] text-ink-3">koniec</span> : started ? <span className="block text-[0.68rem] text-ink-3">trwa</span> : null}
                    </span>
                    <span className="flex min-w-0 items-center gap-3">
                      <span className="hidden size-8 shrink-0 items-center justify-center rounded-full bg-surface-3 text-ink-2 sm:flex" title={SPORT_LABEL[r.sport]}>
                        <SportIcon sport={r.sport} size={15} />
                      </span>
                      <span className="min-w-0">
                        <span className="line-clamp-2 block text-[0.9rem] leading-snug text-ink">
                          {r.home} – {r.away}
                        </span>
                        <span className="block truncate text-[0.75rem] text-ink-3">
                          {r.competition}
                          {r.country ? ` · ${r.country}` : ""}
                          {r.tier && r.tier >= 3 ? " · niższa liga" : ""}
                        </span>
                        <span className="mt-1 block md:hidden">
                          <Verdict r={r} />
                        </span>
                      </span>
                    </span>
                    <span className="hidden min-w-0 md:block">
                      <Verdict r={r} />
                    </span>
                    <span className="num text-right text-[0.9rem] text-ink">
                      {a?.price ? odds(a.price) : "—"}
                      {a?.bookmaker ? <span className="block text-[0.68rem] text-ink-3">{BOOKMAKER_LABEL[a.bookmaker]}</span> : null}
                    </span>
                    <span className="num hidden text-right text-[0.85rem] text-ink-2 md:block">
                      {a && a.stage !== "prefilter" ? pct(a.dataQuality) : "—"}
                      <span className="block text-[0.68rem] text-ink-3">{r.bookmakers.length} buk.</span>
                    </span>
                    <span className="hidden text-ink-3 md:block" aria-hidden>
                      →
                    </span>
                  </Row>
                </li>
              );
            })}
          </ul>
          {filtered.length > shown.length ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3 text-[0.8rem] text-ink-3">
              <span>
                Pokazano <span className="num text-ink-2">{shown.length}</span> z <span className="num text-ink-2">{filtered.length}</span>
              </span>
              <span className="flex gap-2">
                <button type="button" onClick={() => setLimit((n) => n + PAGE)} className="press rounded-full border border-line px-4 py-1.5 text-ink-2 hover:border-line-strong hover:text-ink">
                  Pokaż kolejne {Math.min(PAGE, filtered.length - shown.length)}
                </button>
                <button type="button" onClick={() => setLimit(filtered.length)} className="press rounded-full px-3 py-1.5 text-ink-3 hover:text-ink">
                  Wszystkie
                </button>
              </span>
            </div>
          ) : null}
        </div>
      ) : (
        <EmptyState title="Żadne wydarzenie nie spełnia filtrów" action={<button type="button" onClick={() => setF(init)} className="press rounded-full border border-line px-4 py-2 text-sm text-ink-2 hover:border-line-strong">Wyczyść filtry</button>}>
          Zmień kryteria lub poszerz przedział kursowy.
        </EmptyState>
      )}
    </div>
  );
}

function Verdict({ r }: { r: SlateRow }) {
  const a = r.analysis;
  if (!a) return <span className="text-[0.78rem] text-ink-3">Bez analizy</span>;
  if (r.onCoupon != null)
    return (
      <span className="flex min-w-0 items-center gap-2">
        <span className="shrink-0 rounded-full bg-lime px-2 py-px text-[0.66rem] font-semibold text-lime-ink">AKO #{r.onCoupon}</span>
        <span className="truncate text-[0.8rem] text-ink-2">{describePick(a.market!, a.selection!, a.line, r.home, r.away, r.sport)}</span>
      </span>
    );
  if (a.confidence === "REJECTED") {
    const code = a.codes[0] as RejectionCode | undefined;
    return (
      <span className="flex min-w-0 items-center gap-2">
        <ConfidenceBadge c="REJECTED" size="xs" />
        <span className="truncate text-[0.78rem] text-ink-3">{code ? REJECTION_CODES[code] ?? code : a.reason}</span>
      </span>
    );
  }
  return (
    <span className="flex min-w-0 items-center gap-2">
      <ConfidenceBadge c={a.confidence} size="xs" />
      <span className="truncate text-[0.8rem] text-ink-2">{a.market ? describePick(a.market, a.selection!, a.line, r.home, r.away, r.sport) : a.reason}</span>
    </span>
  );
}

function Select({ label, children, ...p }: { label: string; children: React.ReactNode } & React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <label>
      <span className="sr-only">{label}</span>
      <select {...p} className="field appearance-none bg-[url('data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%2212%22 height=%2212%22 viewBox=%220 0 24 24%22 fill=%22none%22 stroke=%22%23a3b3a8%22 stroke-width=%222%22><path d=%22m6 9 6 6 6-6%22/></svg>')] bg-[length:12px] bg-[right_0.8rem_center] bg-no-repeat pr-8">
        {children}
      </select>
    </label>
  );
}

function SortBtn({ children, active, onClick, right }: { children: React.ReactNode; active: boolean; onClick: () => void; right?: boolean }) {
  return (
    <button type="button" onClick={onClick} className={cx("press inline-flex items-center gap-1 hover:text-ink", active && "text-ink-2", right && "justify-end")}>
      {children}
      <ArrowDownUp className={cx("size-3", active ? "opacity-100" : "opacity-40")} aria-hidden />
    </button>
  );
}
