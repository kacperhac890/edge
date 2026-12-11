import { cx, EmptyState, Pill, SectionTitle } from "@/components/ui";
import { SPORT_LABEL, type Sport } from "@/lib/domain";
import { formatDateTime } from "@/lib/time";
import type { GapReason, sourcesMonitor } from "@/server/queries";

type Monitor = Awaited<ReturnType<typeof sourcesMonitor>>;

const ROLE: Record<string, string> = { calendar: "terminarz", odds: "kursy", stats: "statystyki" };
const REASON: Record<GapReason, { label: string; hint: string }> = {
  provider_lacks: { label: "Dostawca nie ma wydarzenia", hint: "rozgrywka spoza oferty źródła — nie błąd aplikacji" },
  matching: { label: "Jest u dostawcy, nie połączono", hint: "różne nazwy drużyn — do poprawy w mapowaniu" },
  no_stats: { label: "Połączono, brak statystyk", hint: "dostawca zna mecz, ale nie publikuje danych" },
  errors: { label: "Błąd połączenia lub limit", hint: "problem techniczny — ponów analizę" },
};
const STATUS_SEG = [
  { key: "ready", label: "Gotowe", cls: "bg-lime" },
  { key: "partial", label: "Częściowe", cls: "bg-pending" },
  { key: "insufficient", label: "Niewystarczające", cls: "bg-loss" },
  { key: "matching", label: "Błąd łączenia", cls: "bg-info" },
] as const;

export function SourcesMonitor({ m, names }: { m: Monitor; names: Record<string, string> }) {
  if (!m.run || !m.totals) {
    return (
      <section className="card p-5 sm:p-6">
        <SectionTitle>Monitor źródeł danych</SectionTitle>
        <EmptyState title="Brak analizy LIVE">Monitor wypełnia się po pierwszej analizie na prawdziwych danych — pokazuje, ile wydarzeń każde źródło zwróciło, połączyło i dlaczego część nie ma statystyk.</EmptyState>
      </section>
    );
  }
  const t = m.totals;
  const gapsTotal = t.insufficient + t.matching;
  return (
    <section className="card overflow-hidden" aria-labelledby="monitor-title">
      <div className="p-5 sm:p-6">
        <SectionTitle id="monitor-title" aside={`analiza ${formatDateTime(m.run.asOf)} · dzień ${m.run.slateDate}`}>
          Monitor źródeł danych
        </SectionTitle>

        {t.events ? (
          <>
            <p className="text-[0.85rem] text-ink-2">
              Statystyki pobierano dla <span className="num text-ink">{t.events}</span> wydarzeń z kursem w przedziale.
            </p>
            <div className="mt-3 flex h-2.5 gap-[2px] overflow-hidden rounded-full" role="img" aria-label={STATUS_SEG.map((s) => `${s.label}: ${t[s.key]}`).join(", ")}>
              {STATUS_SEG.map((s) => (t[s.key] ? <span key={s.key} className={cx("h-full first:rounded-l-full last:rounded-r-full", s.cls)} style={{ flexGrow: t[s.key] }} /> : null))}
            </div>
            <ul className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1 text-[0.78rem] text-ink-2">
              {STATUS_SEG.map((s) => (
                <li key={s.key} className="inline-flex items-center gap-1.5">
                  <span className={cx("size-2 rounded-full", s.cls)} aria-hidden />
                  {s.label} <span className="num text-ink">{t[s.key]}</span>
                </li>
              ))}
            </ul>
            {gapsTotal ? (
              <dl className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {(Object.keys(REASON) as GapReason[]).map((r) => (
                  <div key={r} className="rounded-[var(--radius)] bg-surface-2 px-3.5 py-3">
                    <dt className="text-[0.78rem] text-ink-2">{REASON[r].label}</dt>
                    <dd className="num mt-1 text-xl font-light text-ink">{t.reasons[r]}</dd>
                    <dd className="mt-0.5 text-[0.72rem] leading-snug text-ink-3">{REASON[r].hint}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </>
        ) : (
          <p className="text-[0.85rem] text-ink-3">W ostatniej analizie żadne wydarzenie nie przeszło do etapu statystyk (brak kursów w przedziale).</p>
        )}
      </div>

      <div className="overflow-x-auto border-t border-line">
        <table className="w-full min-w-[860px] text-[0.8rem]">
          <caption className="sr-only">Wynik każdego dostawcy w ostatniej analizie</caption>
          <thead>
            <tr className="text-left text-[0.72rem] text-ink-3">
              <th className="px-5 py-2.5 font-normal sm:px-6">Źródło</th>
              <th className="px-2 py-2.5 font-normal">Rola</th>
              <th className="px-2 py-2.5 font-normal">Stan</th>
              <th className="px-2 py-2.5 text-right font-normal">Pobrane</th>
              <th className="px-2 py-2.5 text-right font-normal">Połączone</th>
              <th className="px-2 py-2.5 text-right font-normal">Niejedn.</th>
              <th className="px-2 py-2.5 text-right font-normal">Nie znal.</th>
              <th className="px-2 py-2.5 text-right font-normal">Bez danych</th>
              <th className="px-2 py-2.5 text-right font-normal">Błędy / limity</th>
              <th className="px-2 py-2.5 text-right font-normal">Zapytania</th>
              <th className="px-5 py-2.5 font-normal sm:px-6">Ostatnie analizy</th>
            </tr>
          </thead>
          <tbody>
            {m.providers.map((p) => {
              const hist = m.history.map((h) => h.rows.find((x) => x.source === p.source && x.role === p.role));
              return (
                <tr key={`${p.source}-${p.role}`} className="border-t border-line/60 align-top">
                  <td className="px-5 py-3 sm:px-6">
                    <p className="text-ink">{names[p.source] ?? p.source}</p>
                    <p className="mt-0.5 max-w-[22rem] text-[0.72rem] leading-snug text-ink-3">
                      {p.sports.map((s) => SPORT_LABEL[s as Sport] ?? s).join(", ")}
                      {p.competitions.length ? ` · ${p.competitions.length} rozgrywek` : ""}
                    </p>
                    {p.lastError ? <p className="mt-1 text-[0.72rem] text-loss">{p.lastError}</p> : null}
                  </td>
                  <td className="px-2 py-3 text-ink-2">{ROLE[p.role] ?? p.role}</td>
                  <td className="px-2 py-3">
                    <Pill tone={p.status === "ok" ? "lime" : p.status === "warn" ? "warn" : "bad"}>{p.status === "ok" ? "działa" : p.status === "warn" ? "z błędami" : "niedostępne"}</Pill>
                  </td>
                  <td className="num px-2 py-3 text-right text-ink">{p.eventsFetched}</td>
                  <td className="num px-2 py-3 text-right text-ink-2">{p.role === "calendar" ? "—" : p.matched}</td>
                  <td className="num px-2 py-3 text-right text-ink-2">{p.role === "stats" ? p.ambiguous : "—"}</td>
                  <td className="num px-2 py-3 text-right text-ink-2">{p.role === "calendar" ? "—" : p.notFound}</td>
                  <td className="num px-2 py-3 text-right text-ink-2">{p.role === "stats" ? p.noData : "—"}</td>
                  <td className={cx("num px-2 py-3 text-right", p.errors || p.rateLimited ? "text-loss" : "text-ink-3")}>
                    {p.errors} / {p.rateLimited}
                  </td>
                  <td className="num px-2 py-3 text-right text-ink-3">{p.requests ? `${p.requests}${p.cacheHits ? ` (+${p.cacheHits} cache)` : ""}` : "—"}</td>
                  <td className="px-5 py-3 sm:px-6">
                    <span className="flex gap-1" aria-label="Stan w ostatnich analizach, od najnowszej">
                      {hist.map((h, i) => (
                        <span
                          key={i}
                          title={`${m.history[i].slateDate} · ${h ? (h.status === "ok" ? "działa" : `błędy ${h.errors}, limity ${h.rateLimited}`) : "nie używano"}`}
                          className={cx("size-2.5 rounded-[3px]", !h ? "bg-surface-3" : h.status === "ok" ? "bg-lime/80" : h.status === "warn" ? "bg-pending" : "bg-loss")}
                        />
                      ))}
                    </span>
                    <span className="mt-1 block text-[0.7rem] text-ink-3">{formatDateTime(p.finishedAt)} · {(p.ms / 1000).toFixed(1).replace(".", ",")} s</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {m.gaps.length ? (
        <div className="border-t border-line p-5 sm:p-6">
          <h3 className="mb-3 text-[0.88rem] font-medium text-ink">Rozgrywki bez statystyk — przyczyny</h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-[0.8rem]">
              <thead>
                <tr className="text-left text-[0.72rem] text-ink-3">
                  <th className="py-2 pr-3 font-normal">Rozgrywka</th>
                  <th className="px-2 py-2 text-right font-normal">Wydarzeń</th>
                  <th className="px-2 py-2 text-right font-normal">Z danymi</th>
                  <th className="px-2 py-2 text-right font-normal">Bez danych</th>
                  <th className="py-2 pl-3 font-normal">Główna przyczyna</th>
                </tr>
              </thead>
              <tbody>
                {m.gaps.map((g) => {
                  const top = (Object.entries(g.reasons) as Array<[GapReason, number]>).sort((a, b) => b[1] - a[1])[0];
                  return (
                    <tr key={`${g.sport}|${g.competition}`} className="border-t border-line/60">
                      <td className="py-2 pr-3">
                        <span className="text-ink-2">{g.competition}</span> <span className="text-ink-3">· {SPORT_LABEL[g.sport as Sport] ?? g.sport}</span>
                      </td>
                      <td className="num px-2 py-2 text-right text-ink-2">{g.total}</td>
                      <td className="num px-2 py-2 text-right text-ink-2">{g.ready + g.partial}</td>
                      <td className="num px-2 py-2 text-right text-ink">{g.insufficient + g.matching}</td>
                      <td className={cx("py-2 pl-3", top[0] === "provider_lacks" ? "text-ink-3" : top[0] === "matching" ? "text-info" : top[0] === "errors" ? "text-loss" : "text-pending")}>{REASON[top[0]].label}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </section>
  );
}
