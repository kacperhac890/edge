import { ShieldAlert, TrendingUp, UserX, Activity, Scale, Sigma } from "lucide-react";
import type { Narrative } from "@/server/engine/narrative";
import type { AnalysisDetail } from "@/server/engine/selection";
import { describePick, type Market, type Selection, type Sport } from "@/lib/domain";
import { odds, pct, signedPct } from "@/lib/format";
import { cx, Meter } from "../ui";

/**
 * "Dlaczego ten typ?" — every sentence here comes from the stored narrative,
 * which was generated from (and checked against) the engine's fact sheet.
 */
export function WhyThisPick({
  narrative,
  narrativeSource,
  detail,
  modelProb,
  marketProb,
  blendedProb,
  ev,
  dataQuality,
  pick,
  teams,
  compact,
}: {
  narrative: Narrative | null;
  narrativeSource: string | null;
  detail: AnalysisDetail;
  modelProb: number | null;
  marketProb: number | null;
  blendedProb: number | null;
  ev: number | null;
  dataQuality: number;
  pick: { market: Market; selection: Selection; line: number | null } | null;
  teams: { home: string; away: string; sport: Sport };
  compact?: boolean;
}) {
  const chosen = (c: { market: Market; selection: Selection; line: number | null }) =>
    pick != null && c.market === pick.market && c.selection === pick.selection && (c.line ?? null) === (pick.line ?? null);
  const supporting = detail.facts.filter((f) => detail.supporting.includes(f.id));
  const keyStats = supporting.filter((f) => f.values.length).slice(0, compact ? 4 : 6);
  return (
    <div className="space-y-5">
      {narrative ? <p className="text-[0.95rem] leading-relaxed text-ink">{narrative.summary}</p> : null}

      <dl className={cx("grid grid-cols-2 gap-x-4 gap-y-3 rounded-2xl bg-bg-deep/50 p-4", !compact && "sm:grid-cols-4")}>
        <Num k="Model" v={pct(modelProb, 1)} hint="Prawdopodobieństwo z modelu statystycznego dyscypliny" />
        <Num k="Rynek (bez marży)" v={pct(marketProb, 1)} hint="Szansa według kursów innych bukmacherów po usunięciu marży (mediana); gdy wycenia ich mniej niż 3 — według kursu z oferty" />
        <Num k="Ocena łączna" v={pct(blendedProb, 1)} hint="Model i rynek łączone w skali logitowej; waga modelu zależy od jakości danych" />
        <Num k="Wartość / jednostkę" v={signedPct(ev)} hint="EV przy kursie wybranego bukmachera" tone={ev != null && ev >= 0 ? "text-win" : "text-ink"} />
        <div className={cx("col-span-2", !compact && "sm:col-span-4")}>
          <div className="mb-1.5 flex justify-between text-[0.75rem] text-ink-3">
            <span>Jakość danych</span>
            <span className="num text-ink-2">{pct(dataQuality)}</span>
          </div>
          <Meter value={dataQuality} tone={dataQuality >= 0.72 ? "lime" : "warn"} label="Jakość danych" />
        </div>
      </dl>

      {narrative ? (
        <>
          <Block icon={<TrendingUp className="size-4" />} title="Dlaczego ten typ">
            <ul className="space-y-2">
              {narrative.why.map((w, i) => (
                <li key={i} className="flex gap-2.5 text-sm leading-relaxed text-ink-2">
                  <span className="mt-2 size-1 shrink-0 rounded-full bg-lime" aria-hidden />
                  {w.text}
                </li>
              ))}
            </ul>
          </Block>

          {keyStats.length ? (
            <Block icon={<Sigma className="size-4" />} title="Kluczowe statystyki">
              <div className={cx("grid gap-2", !compact && "sm:grid-cols-2")}>
                {keyStats.map((f) => (
                  <div key={f.id} className="rounded-xl border border-line bg-surface/60 px-3 py-2.5">
                    <p className="text-[0.75rem] text-ink-3">{f.title}</p>
                    <p className="num mt-0.5 text-sm text-ink">{f.values.join(" · ")}</p>
                  </div>
                ))}
              </div>
            </Block>
          ) : null}

          <div className={cx("grid gap-5", !compact && "md:grid-cols-2")}>
            <Block icon={<Activity className="size-4" />} title="Forma">
              <p className="text-sm leading-relaxed text-ink-2">{narrative.form.text}</p>
            </Block>
            <Block icon={<UserX className="size-4" />} title="Absencje i składy">
              <p className="text-sm leading-relaxed text-ink-2">{narrative.absences.text}</p>
            </Block>
          </div>

          <Block icon={<ShieldAlert className="size-4" />} title="Scenariusz porażki">
            <ul className="space-y-2">
              {narrative.lossScenario.map((w, i) => (
                <li key={i} className="flex gap-2.5 text-sm leading-relaxed text-ink-2">
                  <span className="mt-2 size-1 shrink-0 rounded-full bg-loss" aria-hidden />
                  {w.text}
                </li>
              ))}
            </ul>
          </Block>

          <Block icon={<Scale className="size-4" />} title="Dlaczego ten rynek, a nie inny">
            <p className="text-sm leading-relaxed text-ink-2">{narrative.marketChoice.text}</p>
            {!compact && detail.alternatives.length > 1 ? (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[420px] text-left text-[0.8rem]">
                  <thead className="text-ink-3">
                    <tr>
                      <th className="py-1.5 pr-3 font-normal">Rynek</th>
                      <th className="py-1.5 pr-3 text-right font-normal">Kurs</th>
                      <th className="py-1.5 pr-3 text-right font-normal">Ocena</th>
                      <th className="py-1.5 text-right font-normal">Wartość</th>
                    </tr>
                  </thead>
                  <tbody className="num">
                    {detail.alternatives.slice(0, 6).map((c, i) => (
                      <tr key={i} className={cx("border-t border-line/70", chosen(c) ? "text-ink" : "text-ink-2")}>
                        <td className="py-1.5 pr-3">
                          {chosen(c) ? <span className="mr-1.5 inline-block size-1.5 rounded-full bg-lime align-middle" aria-label="wybrany" /> : null}
                          {describePick(c.market, c.selection, c.line, teams.home, teams.away, teams.sport)}
                          {!c.inRange ? <span className="ml-1.5 text-ink-3">(poza przedziałem)</span> : null}
                          {c.note ? <span className="ml-1.5 text-ink-3">({c.note})</span> : null}
                        </td>
                        <td className="py-1.5 pr-3 text-right">{odds(c.bestPrice)}</td>
                        <td className="py-1.5 pr-3 text-right">{pct(c.blended, 1)}</td>
                        <td className={cx("py-1.5 text-right", c.ev != null && c.ev >= 0 && "text-win")}>{signedPct(c.ev)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </Block>
        </>
      ) : (
        <p className="text-sm text-ink-3">Niewystarczające dane do rekomendacji.</p>
      )}

      <p className="text-[0.72rem] leading-relaxed text-ink-3">
        {narrativeSource?.startsWith("claude")
          ? `Tekst: Claude (${narrativeSource.slice(7)}) na podstawie arkusza faktów silnika; każda liczba zweryfikowana z danymi.`
          : "Tekst: deterministyczny szablon zbudowany wyłącznie z obliczonych faktów."}{" "}
        {detail.method ? `Model: ${detail.method}.` : null}
      </p>
    </div>
  );
}

function Num({ k, v, hint, tone }: { k: string; v: string; hint: string; tone?: string }) {
  return (
    <div title={hint}>
      <dt className="text-[0.72rem] text-ink-3">{k}</dt>
      <dd className={cx("num mt-0.5 text-lg font-light", tone ?? "text-ink")}>{v}</dd>
    </div>
  );
}

function Block({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <section>
      <h4 className="mb-2 flex items-center gap-2 text-[0.8rem] font-medium text-ink">
        <span className="text-ink-3">{icon}</span>
        {title}
      </h4>
      {children}
    </section>
  );
}
