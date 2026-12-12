import Link from "next/link";
import { EmptyState, PageHeader, Pill, ResultBadge, SectionTitle } from "@/components/ui";
import { BOOKMAKER_LABEL } from "@/lib/domain";
import { odds, pct } from "@/lib/format";
import { addDays, formatDateShort, formatDateTime, warsawDate } from "@/lib/time";
import { couponsHref, eventHref, historyHref, runHref, STATIC_SITE, STATIC_WINDOW_BACK } from "@/lib/links";
import { couponsFor, runs } from "@/server/queries";

const TRIGGER: Record<string, string> = { manual: "ręcznie", schedule: "harmonogram", backfill: "historia", cli: "CLI", recheck: "weryfikacja" };

export async function HistoryView({ view }: { view: "coupons" | "runs" }) {
  const today = warsawDate();
  // A static snapshot carries run pages for recent days only.
  const runLinked = (slateDate: string) => !STATIC_SITE || slateDate >= addDays(today, -STATIC_WINDOW_BACK);
  const [list, coupons] = await Promise.all([runs(120), couponsFor({})]);
  const days = [...new Set(coupons.map((c) => c.slateDate))];
  return (
    <div className="space-y-6">
      <PageHeader
        title="Historia analiz"
        sub="Każda rekomendacja zapisana jest z kursem i czasem publikacji. Baza danych blokuje jej późniejszą zmianę."
        actions={
          <div className="flex rounded-full border border-line bg-surface/60 p-1 text-sm" role="tablist">
            <Link href={historyHref("coupons")} role="tab" aria-selected={view === "coupons"} className={`press rounded-full px-4 py-1.5 ${view === "coupons" ? "bg-surface-3 text-ink" : "text-ink-3 hover:text-ink-2"}`}>
              Kupony
            </Link>
            <Link href={historyHref("runs")} role="tab" aria-selected={view === "runs"} className={`press rounded-full px-4 py-1.5 ${view === "runs" ? "bg-surface-3 text-ink" : "text-ink-3 hover:text-ink-2"}`}>
              Przebiegi
            </Link>
          </div>
        }
      />

      {view === "coupons" ? (
        days.length ? (
          <div className="space-y-6">
            {days.map((d) => {
              const xs = coupons.filter((c) => c.slateDate === d);
              return (
                <section key={d}>
                  <SectionTitle aside={<Link href={couponsHref(d, today)} className="press hover:text-ink">Szczegóły dnia</Link>}>
                    <span className="num">{formatDateShort(d)}</span>
                  </SectionTitle>
                  <div className="card divide-y divide-line/60">
                    {xs.map((c) => (
                      <details key={c.id} className="group">
                        <summary className="row-hover press grid cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-4 px-5 py-3.5">
                          <span className="rounded-full bg-surface-3 px-2.5 py-0.5 text-[0.72rem] text-ink-2">AKO #{c.number}</span>
                          <span className="min-w-0 truncate text-[0.85rem] text-ink-2">
                            <span className="num text-ink">{odds(c.totalOdds)}</span> · {BOOKMAKER_LABEL[c.bookmaker]} · {c.legs.length} zdarzeń · szac. {pct(c.combinedProb)}
                            {c.mode === "DEMO" ? <Pill tone="warn" className="ml-2">DEMO</Pill> : null}
                          </span>
                          <ResultBadge r={c.status} />
                        </summary>
                        <ul className="bg-bg-deep/30 px-5 pb-3 pt-1">
                          {c.legs.map((l) => (
                            <li key={l.pickId} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 py-1.5 text-[0.8rem]">
                              <Link prefetch={false} href={eventHref(l.eventId)} className="truncate text-ink-2 hover:text-ink">
                                {l.home} – {l.away}
                              </Link>
                              <span className="num text-ink-3">
                                {odds(l.price)}
                                {l.finalScore ? ` · ${l.finalScore}` : ""}
                              </span>
                              <ResultBadge r={l.result} short />
                            </li>
                          ))}
                          <li className="pt-1 text-[0.7rem] text-ink-3">Opublikowano {formatDateTime(c.createdAt)}{c.settledAt ? ` · rozliczono ${formatDateTime(c.settledAt)}` : ""}</li>
                        </ul>
                      </details>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        ) : (
          <EmptyState title="Brak zapisanych kuponów">Kupony pojawią się po pierwszej analizie, która znajdzie wystarczająco dobre zdarzenia.</EmptyState>
        )
      ) : list.length ? (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[760px] text-[0.83rem]">
            <thead className="text-left text-[0.72rem] text-ink-3">
              <tr>
                <th className="px-5 py-3 font-normal">#</th>
                <th className="py-3 pr-3 font-normal">Dzień</th>
                <th className="py-3 pr-3 font-normal">Stan danych</th>
                <th className="py-3 pr-3 font-normal">Wyzwalacz</th>
                <th className="py-3 pr-3 font-normal">Status</th>
                <th className="py-3 pr-3 text-right font-normal">Wydarzenia</th>
                <th className="py-3 pr-3 text-right font-normal">HIGH</th>
                <th className="py-3 pr-5 text-right font-normal">Kupony</th>
              </tr>
            </thead>
            <tbody className="num">
              {list.map((r) => (
                <tr key={r.id} className="row-hover border-t border-line/60">
                  <td className="px-5 py-2.5">
                    {runLinked(r.slateDate) ? (
                      <Link href={runHref(r.id)} className="text-ink hover:underline hover:underline-offset-4">
                        {r.id}
                      </Link>
                    ) : (
                      <span className="text-ink-2" title="Szczegóły starszych przebiegów są dostępne w wersji z serwerem">
                        {r.id}
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 pr-3 text-ink-2">{formatDateShort(r.slateDate)}</td>
                  <td className="py-2.5 pr-3 text-ink-3">{formatDateTime(r.asOf)}</td>
                  <td className="py-2.5 pr-3 font-sans text-ink-3">
                    {TRIGGER[r.trigger] ?? r.trigger} · {r.mode}
                  </td>
                  <td className="py-2.5 pr-3 font-sans">
                    <Pill tone={r.status === "ok" ? "lime" : r.status === "warn" ? "warn" : r.status === "error" ? "bad" : "default"}>{r.status === "ok" ? "OK" : r.status === "warn" ? "ostrzeżenia" : r.status === "error" ? "błąd" : "w toku"}</Pill>
                  </td>
                  <td className="py-2.5 pr-3 text-right text-ink-2">{r.counts?.fetched ?? "—"}</td>
                  <td className="py-2.5 pr-3 text-right text-ink-2">{r.counts?.high ?? "—"}</td>
                  <td className="py-2.5 pr-5 text-right text-ink">
                    {r.counts?.couponsNew ?? 0}
                    <span className="text-ink-3"> / {r.counts?.coupons ?? 0}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="px-5 py-3 text-[0.72rem] text-ink-3">Kupony: nowe w tym przebiegu / łącznie dla dnia.</p>
        </div>
      ) : (
        <EmptyState title="Brak przebiegów analizy" />
      )}
    </div>
  );
}
