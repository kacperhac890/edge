import { Check, CircleDashed, CircleHelp, Minus } from "lucide-react";
import { cx, Pill, SectionTitle } from "@/components/ui";
import { ATTEMPT_LABEL, DATA_STATUS_LABEL, type CoverageState, type DataCoverage, type DataStatus } from "@/server/engine/coverage";

const STATE: Record<CoverageState, { label: string; icon: typeof Check; tone: string }> = {
  OK: { label: "OK", icon: Check, tone: "text-lime" },
  PARTIAL: { label: "Częściowe", icon: CircleDashed, tone: "text-pending" },
  UNKNOWN: { label: "Nieznane", icon: CircleHelp, tone: "text-ink-3" },
  NOT_AVAILABLE: { label: "Brak", icon: Minus, tone: "text-loss" },
};

const STATUS_TONE: Record<DataStatus, "lime" | "warn" | "bad" | "info"> = {
  READY: "lime",
  PARTIAL: "warn",
  INSUFFICIENT: "bad",
  MATCHING_ERROR: "info",
};

const OUTCOME_TONE: Record<string, string> = {
  same_source: "text-lime",
  matched: "text-lime",
  ambiguous: "text-info",
  not_found: "text-ink-2",
  no_data: "text-pending",
  error: "text-loss",
  rate_limited: "text-loss",
  out_of_range: "text-ink-3",
  unsupported_sport: "text-ink-3",
  skipped: "text-ink-3",
};

/** What we actually know about the event, item by item, and which sources were asked. */
export function DataCoverageCard({ coverage }: { coverage: DataCoverage }) {
  return (
    <section className="rise card p-5 sm:p-6" aria-labelledby="coverage-title">
      <SectionTitle id="coverage-title" aside={<Pill tone={STATUS_TONE[coverage.status]}>{DATA_STATUS_LABEL[coverage.status]}</Pill>}>
        Pokrycie danych
      </SectionTitle>
      {coverage.reasons.length ? (
        <div className="mb-4 space-y-1">
          {coverage.reasons.map((r, i) => (
            <p key={i} className="text-[0.85rem] text-ink-2">
              {r}
            </p>
          ))}
        </div>
      ) : null}

      <dl className="grid gap-x-6 gap-y-2.5 sm:grid-cols-2">
        {coverage.items.map((it) => {
          const s = STATE[it.state];
          const Icon = s.icon;
          return (
            <div key={it.key} className="flex items-start gap-3 border-b border-line pb-2.5 last:border-0 sm:[&:nth-last-child(2)]:border-0">
              <Icon className={cx("mt-0.5 size-4 shrink-0", s.tone)} aria-hidden />
              <div className="min-w-0 flex-1">
                <dt className="flex items-baseline justify-between gap-2 text-sm text-ink">
                  {it.label}
                  <span className={cx("text-[0.72rem] font-medium", s.tone)}>{s.label}</span>
                </dt>
                <dd className="mt-0.5 text-[0.78rem] leading-snug text-ink-3">{it.note}</dd>
              </div>
            </div>
          );
        })}
      </dl>

      {coverage.attempts.length ? (
        <div className="mt-5 border-t border-line pt-4">
          <h3 className="mb-2.5 text-[0.82rem] font-medium text-ink-2">Sprawdzone źródła statystyk</h3>
          <ol className="space-y-3">
            {coverage.attempts.map((a, i) => (
              <li key={`${a.source}-${i}`} className="text-[0.82rem]">
                <p className="flex flex-wrap items-baseline gap-x-2">
                  <span className="num text-ink-3">{i + 1}.</span>
                  <span className="font-medium text-ink">{a.name}</span>
                  <span className={OUTCOME_TONE[a.outcome] ?? "text-ink-2"}>{ATTEMPT_LABEL[a.outcome]}</span>
                  {a.confidence != null && a.outcome !== "same_source" ? <span className="num text-ink-3">pewność identyfikacji {Math.round(a.confidence * 100)}%</span> : null}
                </p>
                {a.label ? <p className="mt-0.5 pl-5 text-ink-2">{a.outcome === "not_found" ? "Najbliższy kandydat: " : ""}{a.label}</p> : null}
                <p className="mt-0.5 pl-5 text-ink-3">
                  {a.detail}
                  {a.contributed?.length ? ` · wkład: ${a.contributed.join(", ")}` : ""}
                </p>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </section>
  );
}
