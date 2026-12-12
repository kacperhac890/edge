"use client";

import Link from "next/link";
import { useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowUpRight, BellRing, ChevronDown, ShieldCheck, ShieldX } from "lucide-react";
import { BOOKMAKER_LABEL, describePick, SPORT_LABEL } from "@/lib/domain";
import { odds, pct, plural } from "@/lib/format";
import { formatTime, relativeMinutes } from "@/lib/time";
import { eventHref } from "@/lib/links";
import type { CouponView, LegView } from "@/server/queries";
import { WhyThisPick } from "../analysis/why";
import { SportIcon } from "../sport-icon";
import { ConfidenceBadge, cx, ResultBadge } from "../ui";

export function CouponCard({ c, defaultOpen }: { c: CouponView; defaultOpen?: number }) {
  const [open, setOpen] = useState<number | null>(defaultOpen ?? null);
  const [checksOpen, setChecksOpen] = useState(false);
  const reduce = useReducedMotion();
  const sports = [...new Set(c.legs.map((l) => l.sport))];
  const starts = c.legs.map((l) => l.startTime).sort();
  const passed = c.validation.checks.filter((k) => k.ok).length;
  const freshness = Math.max(...c.legs.map((l) => l.analysis.detail.freshness?.oddsAgeMin ?? 0));
  const alerts = c.legs.flatMap((l) => (l.checks[0]?.alerts ?? []).map((a) => ({ leg: l, a })));

  return (
    <article className="card relative mt-4 min-w-0 overflow-visible" aria-labelledby={`coupon-${c.id}`}>
      {/* Notch tab — the reference's "Live" pill, carrying the coupon number */}
      <div className="absolute left-1/2 top-0 -translate-x-1/2 -translate-y-1/2">
        <div className="rounded-full bg-bg p-1.5">
          {c.kind === "short" ? (
            <span className="block rounded-full border border-lime/70 bg-surface-3 px-4 py-[3px] text-[0.75rem] font-semibold tracking-wide text-lime" title="Krótki kupon: 2–3 zdarzenia o wyższym kursie">
              Krótki #{c.number}
            </span>
          ) : (
            <span className="block rounded-full bg-lime px-4 py-1 text-[0.75rem] font-semibold tracking-wide text-lime-ink">AKO #{c.number}</span>
          )}
        </div>
      </div>

      <header className="flex items-start justify-between gap-4 px-5 pb-4 pt-7 sm:px-6">
        <div className="min-w-0">
          <p id={`coupon-${c.id}`} className="text-[0.8rem] text-ink-3">
            {BOOKMAKER_LABEL[c.bookmaker]} · {c.legs.length} {plural(c.legs.length, "zdarzenie", "zdarzenia", "zdarzeń")} · {sports.map((s) => SPORT_LABEL[s]).join(", ")}
          </p>
          <p className="num mt-1 text-[2.6rem] font-extralight leading-none tracking-[-0.03em] text-ink">{odds(c.totalOdds)}</p>
          <p className="mt-1.5 text-[0.8rem] text-ink-3">
            Starty {formatTime(starts[0])}–{formatTime(starts[starts.length - 1])} · szac. szansa kuponu <span className="num text-ink-2">{pct(c.combinedProb)}</span>
          </p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <ResultBadge r={c.status} />
          {c.mode === "DEMO" ? <span className="text-[0.68rem] font-semibold tracking-[0.12em] text-pending">DEMO</span> : null}
        </div>
      </header>

      <ol className="border-t border-line/70">
        {c.legs.map((l, i) => (
          <li key={l.pickId} className="border-b border-line/60 last:border-b-0">
            <button
              type="button"
              onClick={() => setOpen(open === i ? null : i)}
              aria-expanded={open === i}
              className="row-hover press flex w-full items-center gap-3 px-5 py-3.5 text-left sm:px-6"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-3 text-ink-2" title={SPORT_LABEL[l.sport]}>
                <SportIcon sport={l.sport} size={17} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2 text-[0.75rem] text-ink-3">
                  <span className="num">{formatTime(l.startTime)}</span>
                  <span className="truncate">{l.competition}</span>
                </span>
                <span className="block truncate text-[0.92rem] text-ink">
                  {l.home} – {l.away}
                </span>
                <span className="block truncate text-[0.82rem] text-lime/90">{describePick(l.market, l.selection, l.line, l.home, l.away, l.sport)}</span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <span className="num text-[1.05rem] text-ink">{odds(l.price)}</span>
                {l.result !== "PENDING" ? <ResultBadge r={l.result} short /> : <ConfidenceBadge c={l.confidence} size="xs" />}
              </span>
              <ChevronDown className={cx("size-4 shrink-0 text-ink-3 transition-transform duration-200", open === i && "rotate-180")} aria-hidden />
            </button>
            <AnimatePresence initial={false}>
              {open === i ? (
                <motion.div
                  key="why"
                  initial={reduce ? { opacity: 0 } : { opacity: 0, height: 0 }}
                  animate={reduce ? { opacity: 1 } : { opacity: 1, height: "auto" }}
                  exit={reduce ? { opacity: 0 } : { opacity: 0, height: 0 }}
                  transition={{ duration: 0.24, ease: [0.23, 1, 0.32, 1] }}
                  className="overflow-hidden"
                >
                  <LegDetail l={l} />
                </motion.div>
              ) : null}
            </AnimatePresence>
          </li>
        ))}
      </ol>

      {alerts.length ? (
        <div className="border-t border-line/70 px-5 py-3 sm:px-6">
          {alerts.slice(0, 4).map((x, i) => (
            <p key={i} className="flex items-start gap-2 text-[0.8rem] text-pending">
              <BellRing className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>
                <span className="text-ink-2">{x.leg.home} – {x.leg.away}:</span> {x.a}
              </span>
            </p>
          ))}
        </div>
      ) : null}

      <footer className="rounded-b-[var(--radius-lg)] border-t border-line/70 bg-bg-deep/40 px-5 py-3 sm:px-6">
        <button type="button" onClick={() => setChecksOpen((v) => !v)} aria-expanded={checksOpen} className="press flex w-full items-center justify-between gap-3 text-left text-[0.8rem] text-ink-3">
          <span className="flex items-center gap-2">
            {passed === c.validation.checks.length ? <ShieldCheck className="size-4 text-win" aria-hidden /> : <ShieldX className="size-4 text-loss" aria-hidden />}
            Walidacja {passed}/{c.validation.checks.length} · kursy sprzed {Math.round(freshness)} min w chwili publikacji ({formatTime(c.createdAt)})
          </span>
          <ChevronDown className={cx("size-4 transition-transform duration-200", checksOpen && "rotate-180")} aria-hidden />
        </button>
        {checksOpen ? (
          <ul className="mt-3 space-y-1.5">
            {c.validation.checks.map((k) => (
              <li key={k.key} className="flex gap-2 text-[0.78rem]">
                <span className={cx("mt-1.5 size-1.5 shrink-0 rounded-full", k.ok ? "bg-win" : "bg-loss")} aria-hidden />
                <span>
                  <span className="text-ink-2">{k.label}:</span> <span className="text-ink-3">{k.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </footer>
    </article>
  );
}

function LegDetail({ l }: { l: LegView }) {
  const check = l.checks[0];
  return (
    <div className="space-y-4 bg-bg-deep/35 px-5 pb-6 pt-4 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-ink">Dlaczego ten typ?</h3>
        <Link prefetch={false} href={eventHref(l.eventId)} className="press inline-flex items-center gap-1 text-[0.8rem] text-ink-2 hover:text-ink">
          Pełna analiza wydarzenia <ArrowUpRight className="size-3.5" aria-hidden />
        </Link>
      </div>
      {l.finalScore ? <p className="text-[0.8rem] text-ink-3">Wynik: <span className="num text-ink-2">{l.finalScore}</span></p> : null}
      {check ? (
        <p className="text-[0.78rem] text-ink-3">
          Ponowna weryfikacja {relativeMinutes(check.checkedAt)}: kurs {check.priceNow != null ? <span className="num text-ink-2">{odds(check.priceNow)}</span> : "niedostępny"}, składy:{" "}
          {check.lineupStatus === "confirmed" ? "potwierdzone" : check.lineupStatus === "predicted" ? "przewidywane" : "nieznane"}.
        </p>
      ) : null}
      <WhyThisPick
        narrative={l.analysis.narrative}
        narrativeSource={l.analysis.narrativeSource}
        detail={l.analysis.detail}
        modelProb={l.modelProb}
        marketProb={l.analysis.marketProb}
        blendedProb={l.blendedProb}
        ev={l.analysis.ev}
        dataQuality={l.analysis.dataQuality}
        pick={{ market: l.market, selection: l.selection, line: l.line }}
        teams={{ home: l.home, away: l.away, sport: l.sport }}
        compact
      />
    </div>
  );
}
