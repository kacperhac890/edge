"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { SPORT_LABEL, type Confidence, type Sport } from "@/lib/domain";
import { eventHref } from "@/lib/links";
import { SportIcon } from "../sport-icon";
import { cx } from "../ui";

export interface FieldEvent {
  id: string;
  sport: Sport;
  hour: number;
  time: string;
  label: string;
  competition: string;
  conf: Confidence | null;
  onCoupon: number | null;
  finished: boolean;
  pick: string | null;
  /** Whether the event has its own page (a static snapshot carries pages for analysed events only). */
  linked: boolean;
}

/**
 * The day's slate laid on a tilted field: time runs left→right, each lane is a
 * discipline. Lime marks what the engine selected; everything else stays quiet.
 */
export function SlateField({ events, sports, nowHour, from, to }: { events: FieldEvent[]; sports: Sport[]; nowHour: number | null; from: number; to: number }) {
  const stage = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ e: FieldEvent; x: number; y: number } | null>(null);
  const span = Math.max(1, to - from);
  const x = (h: number) => `${(((h - from) / span) * 88 + 8).toFixed(3)}%`;
  const laneY = (s: Sport) => `${(((sports.indexOf(s) + 0.5) / sports.length) * 84 + 8).toFixed(3)}%`;
  const ticks: number[] = [];
  for (let h = Math.ceil(from); h <= Math.floor(to); h += span > 10 ? 2 : 1) ticks.push(h);

  function show(e: FieldEvent, el: HTMLElement) {
    const st = stage.current?.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (!st) return;
    setHover({ e, x: r.left + r.width / 2 - st.left, y: r.top - st.top });
  }

  return (
    <div ref={stage} className="field-stage relative select-none" onMouseLeave={() => setHover(null)}>
      <div
        className="field-plane relative -mb-[24%] aspect-[16/10] rounded-[28px] sm:-mb-[19%] border border-line-strong sm:aspect-[16/8]"
        style={{
          background:
            "repeating-linear-gradient(90deg, oklch(0.25 0.035 152 / 0.55) 0 6.25%, oklch(0.225 0.032 154 / 0.55) 6.25% 12.5%), linear-gradient(180deg, oklch(0.24 0.035 152), oklch(0.19 0.028 156))",
        }}
      >
        {/* field markings — a quiet nod to the pitch */}
        <svg className="pointer-events-none absolute inset-0 size-full" viewBox="0 0 160 80" preserveAspectRatio="none" aria-hidden>
          <g fill="none" stroke="oklch(0.95 0.02 130 / 0.12)" strokeWidth="0.35">
            <rect x="3" y="3" width="154" height="74" rx="4" />
            <line x1="80" y1="3" x2="80" y2="77" />
            <ellipse cx="80" cy="40" rx="11" ry="11" />
          </g>
        </svg>
        {/* lanes */}
        {sports.map((s) => (
          <div key={s} className="absolute inset-x-0 border-t border-dashed border-ink/[0.06]" style={{ top: laneY(s) }}>
            <span className="absolute left-[2.2%] -translate-y-1/2 text-ink-3/80" title={SPORT_LABEL[s]}>
              <SportIcon sport={s} size={14} />
            </span>
          </div>
        ))}
        {/* hours */}
        {ticks.map((h) => (
          <span key={h} className="num absolute bottom-[2.5%] -translate-x-1/2 text-[0.62rem] text-ink-3/80" style={{ left: x(h) }}>
            {String(h).padStart(2, "0")}:00
          </span>
        ))}
        {nowHour != null && nowHour >= from && nowHour <= to ? (
          <div className="absolute inset-y-[6%] w-px bg-gradient-to-b from-transparent via-ink/40 to-transparent" style={{ left: x(nowHour) }} aria-hidden>
            <span className="absolute -top-0.5 left-1/2 -translate-x-1/2 rounded-full bg-ink/80 px-1.5 text-[0.55rem] font-medium text-bg">teraz</span>
          </div>
        ) : null}
        {/* events */}
        {events.map((e, i) => {
          const strong = e.onCoupon != null || e.conf === "HIGH";
          const Dot = e.linked ? Link : "span";
          return (
            <Dot
              key={e.id}
              href={e.linked ? eventHref(e.id) : undefined!}
              tabIndex={strong && e.linked ? 0 : -1}
              aria-label={`${e.label}, ${e.time}${e.onCoupon ? `, na kuponie ${e.onCoupon}` : e.conf ? `, ocena ${e.conf}` : ""}`}
              onMouseEnter={(ev) => show(e, ev.currentTarget)}
              onFocus={(ev) => show(e, ev.currentTarget)}
              onBlur={() => setHover(null)}
              className="field-dot absolute -translate-x-1/2 -translate-y-1/2 p-1.5"
              style={{ left: x(e.hour), top: laneY(e.sport), animationDelay: `${Math.min(600, i * 6)}ms` }}
            >
              <span
                className={cx(
                  "block rounded-full transition-transform duration-200",
                  e.onCoupon != null
                    ? "size-3.5 bg-lime shadow-[0_0_0_4px_oklch(0.915_0.19_123/0.18),0_0_18px_oklch(0.915_0.19_123/0.55)]"
                    : e.conf === "HIGH"
                      ? "size-3 border-2 border-lime bg-transparent"
                      : e.conf === "MODERATE"
                        ? "size-2 bg-moderate/80"
                        : e.conf === "LOW"
                          ? "size-2 bg-ink-2/60"
                          : "size-1.5 bg-ink-3/45",
                  e.finished && "opacity-45",
                  strong && "hover:scale-125",
                )}
              />
            </Dot>
          );
        })}
      </div>

      {hover ? (
        <div
          role="tooltip"
          className="pointer-events-none absolute z-[var(--z-popover)] w-max max-w-[260px] -translate-x-1/2 -translate-y-full rounded-xl border border-line bg-surface-2 px-3 py-2 text-xs shadow-[var(--shadow-pop)]"
          style={{ left: hover.x, top: hover.y - 8 }}
        >
          <p className="text-ink-3">
            <span className="num">{hover.e.time}</span> · {hover.e.competition}
          </p>
          <p className="mt-0.5 text-[0.82rem] text-ink">{hover.e.label}</p>
          {hover.e.pick ? <p className="mt-0.5 text-lime">{hover.e.pick}</p> : null}
          <p className="mt-1 text-ink-3">
            {hover.e.onCoupon != null ? `Na kuponie AKO #${hover.e.onCoupon}` : hover.e.conf === "REJECTED" ? "Odrzucone przez silnik" : hover.e.conf ? `Ocena: ${hover.e.conf}` : "Bez analizy"}
          </p>
        </div>
      ) : null}

      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-[0.72rem] text-ink-3">
        <li className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-lime" /> na kuponie
        </li>
        <li className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-full border-2 border-lime" /> HIGH
        </li>
        <li className="flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-moderate/80" /> MODERATE
        </li>
        <li className="flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-ink-2/60" /> LOW
        </li>
        <li className="flex items-center gap-1.5">
          <span className="size-1.5 rounded-full bg-ink-3/50" /> odrzucone
        </li>
      </ul>
    </div>
  );
}
