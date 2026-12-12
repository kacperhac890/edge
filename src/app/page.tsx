import Link from "next/link";
import { ArrowUpRight, CalendarX2, ChevronRight } from "lucide-react";
import { CouponCard } from "@/components/coupon/coupon-card";
import { PipelineSteps } from "@/components/dashboard/pipeline-steps";
import { Sparkline } from "@/components/charts/sparkline";
import { SportIcon } from "@/components/sport-icon";
import { ConfidenceBadge, DemoNotice, EmptyState, SectionTitle } from "@/components/ui";
import { describePick, SPORT_LABEL, SPORTS, type Sport } from "@/lib/domain";
import { odds, pct, plural, signedPct, units } from "@/lib/format";
import { formatTime, warsawDate, warsawHour } from "@/lib/time";
import { eventHref, HOW_TO_ANALYSE } from "@/lib/links";
import { couponsFor, engineStatus, recentForm, slate } from "@/server/queries";

function greeting(hour: number) {
  if (hour < 5) return "Dobry wieczór";
  if (hour < 12) return "Dzień dobry";
  if (hour < 18) return "Miłego popołudnia";
  return "Dobry wieczór";
}

export default async function Dashboard() {
  const today = warsawDate();
  const [{ run, rows }, coupons, form, status] = await Promise.all([slate(today), couponsFor({ date: today }), recentForm(30), engineStatus()]);
  const nowH = warsawHour(new Date());

  // The day by sport: how many events, how many had a price in range, how many qualified.
  const bySport = (SPORTS as readonly Sport[])
    .map((sport) => {
      const xs = rows.filter((r) => r.sport === sport);
      return {
        sport,
        events: xs.length,
        inRange: xs.filter((r) => r.analysis && r.analysis.stage !== "prefilter").length,
        high: xs.filter((r) => r.analysis?.confidence === "HIGH").length,
        onCoupons: xs.filter((r) => r.onCoupon != null).length,
      };
    })
    .filter((x) => x.events > 0)
    .sort((a, b) => b.high - a.high || b.inRange - a.inRange || b.events - a.events);
  const maxHigh = Math.max(1, ...bySport.map((x) => x.high));

  const recs = rows
    .filter((r) => r.analysis && (r.analysis.confidence === "HIGH" || r.analysis.confidence === "MODERATE") && r.onCoupon == null && new Date(r.startTime) > new Date())
    .sort((a, b) => (a.analysis!.confidence === b.analysis!.confidence ? (b.analysis!.ev ?? 0) - (a.analysis!.ev ?? 0) : a.analysis!.confidence === "HIGH" ? -1 : 1))
    .slice(0, 6);

  const c = run?.counts;
  const funnel = c
    ? [
        { k: "Pobrane", v: c.fetched },
        { k: "Przeanalizowane", v: c.analysed },
        { k: "Odrzucone", v: c.rejected },
        { k: "Zakwalifikowane", v: c.qualified, hint: "Typy z oceną HIGH — jedyne dopuszczane na kupony" },
        { k: "Kupony", v: c.coupons, accent: true },
      ]
    : [];

  return (
    <div className="space-y-10">
      <section className="rise">
        <p className="text-sm text-ink-3">{greeting(nowH)}</p>
        <h1 className="mt-1 max-w-3xl text-[1.75rem] font-light leading-[1.15] tracking-[-0.025em] text-ink sm:text-[2.15rem]">
          {!run ? (
            "Dzisiejsza analiza jeszcze się nie odbyła."
          ) : coupons.length ? (
            <>
              {couponHeadline(coupons.filter((x) => x.kind !== "short").length, coupons.filter((x) => x.kind === "short").length)} z {c?.fetched ?? 0} wydarzeń — reszta nie przeszła progu jakości.
            </>
          ) : (
            <>Dziś brak rekomendacji. Żadna kombinacja nie spełniła wymagań jakości.</>
          )}
        </h1>
        <p className="mt-2 text-sm text-ink-3">
          {run ? `Analiza z ${formatTime(run.asOf)} · uruchamiana tylko na żądanie` : HOW_TO_ANALYSE}
        </p>
      </section>

      {status.mode === "DEMO" ? <DemoNotice /> : null}

      <section className="rise rise-1" aria-labelledby="today-picks">
        <SectionTitle id="today-picks" aside={coupons.length ? <Link href="/coupons" className="press hover:text-ink">Archiwum kuponów</Link> : null}>
          Kupony na dziś
        </SectionTitle>
        {coupons.length ? (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-2 2xl:grid-cols-3">
            {coupons.map((cp) => (
              <CouponCard key={cp.id} c={cp} />
            ))}
          </div>
        ) : (
          <EmptyState icon={<CalendarX2 className="size-6" />} title={run ? "Brak rekomendacji na dziś" : "Analiza jeszcze nie została uruchomiona"}>
            {run
              ? [run.steps.find((s) => s.key === "coupons")?.detail, run.steps.find((s) => s.key === "coupons-short")?.detail].filter(Boolean).join(" · ") || "Niewystarczające dane do rekomendacji."
              : HOW_TO_ANALYSE}
          </EmptyState>
        )}
      </section>

      {rows.length ? (
        <section className="rise rise-2 grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <div className="card p-4 sm:p-6">
            <SectionTitle aside={<Link href="/events" className="press inline-flex items-center gap-1 hover:text-ink">Wszystkie wydarzenia <ChevronRight className="size-3.5" /></Link>}>Dyscypliny dziś</SectionTitle>
            <div className="-mx-4 overflow-x-auto sm:-mx-6">
              <table className="w-full min-w-[30rem] text-sm">
                <thead>
                  <tr className="text-left text-[0.72rem] text-ink-3">
                    <th className="px-4 pb-2 font-normal sm:px-6">Dyscyplina</th>
                    <th className="pb-2 pr-4 text-right font-normal">Wydarzenia</th>
                    <th className="pb-2 pr-4 text-right font-normal" title="Kurs w przedziale 1,20–1,30 i komplet podstawowych danych">Analizowane</th>
                    <th className="pb-2 pr-4 font-normal" title="Typy z oceną HIGH — jedyne dopuszczane na kupony">HIGH</th>
                    <th className="pb-2 pr-4 text-right font-normal sm:pr-6">Na kuponach</th>
                  </tr>
                </thead>
                <tbody className="num">
                  {bySport.map((x) => (
                    <tr key={x.sport} className="border-t border-line/60">
                      <td className="px-4 py-2.5 font-sans sm:px-6">
                        <span className="flex items-center gap-2.5 text-ink">
                          <SportIcon sport={x.sport} size={15} className="text-ink-3" />
                          {SPORT_LABEL[x.sport]}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4 text-right text-ink-2">{x.events}</td>
                      <td className="py-2.5 pr-4 text-right text-ink-2">{x.inRange}</td>
                      <td className="py-2.5 pr-4">
                        <span className="flex items-center gap-2.5">
                          <span className="w-7 text-right text-ink">{x.high}</span>
                          <span className="h-1.5 w-24 overflow-hidden rounded-full bg-surface-3" aria-hidden>
                            <span className="block h-full rounded-full bg-lime" style={{ width: `${(x.high / maxHigh) * 100}%` }} />
                          </span>
                        </span>
                      </td>
                      <td className={`py-2.5 pr-4 text-right sm:pr-6 ${x.onCoupons ? "text-lime" : "text-ink-3"}`}>{x.onCoupons || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="card flex flex-col p-5 sm:p-6">
            <SectionTitle>Lejek analizy</SectionTitle>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3 xl:grid-cols-2">
              {funnel.map((f) => (
                <div key={f.k} title={f.hint}>
                  <dt className="text-[0.75rem] text-ink-3">{f.k}</dt>
                  <dd className={`num mt-1 text-[1.75rem] font-extralight leading-none tracking-[-0.02em] ${f.accent ? "text-lime" : "text-ink"}`}>{f.v}</dd>
                </div>
              ))}
            </dl>
            {c ? (
              <p className="mt-5 text-[0.8rem] leading-relaxed text-ink-3">
                HIGH {c.high} · MODERATE {c.moderate} · LOW {c.low}. Na kupony trafiają wyłącznie typy HIGH, każde wydarzenie najwyżej raz dziennie.
              </p>
            ) : null}
            <div className="mt-auto pt-5">
              <Link href="/analysis" className="press inline-flex items-center gap-1.5 text-[0.85rem] text-ink-2 hover:text-ink">
                Przebieg analizy i powody odrzuceń <ArrowUpRight className="size-3.5" />
              </Link>
            </div>
          </div>
        </section>
      ) : null}


      <section className="rise rise-3 grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="card p-5 sm:p-6">
          <SectionTitle aside="poza kuponami">Inne zakwalifikowane typy</SectionTitle>
          {recs.length ? (
            <ul className="-mx-2">
              {recs.map((r) => (
                <li key={r.id}>
                  <Link prefetch={false} href={eventHref(r.id)} className="row-hover press flex items-center gap-3 rounded-xl px-2 py-2.5">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-surface-3 text-ink-2">
                      <SportIcon sport={r.sport} size={15} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[0.88rem] text-ink">
                        {r.home} – {r.away}
                      </span>
                      <span className="block truncate text-[0.78rem] text-ink-3">
                        <span className="num">{formatTime(r.startTime)}</span> · {describePick(r.analysis!.market!, r.analysis!.selection!, r.analysis!.line, r.home, r.away, r.sport)}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <span className="num text-sm text-ink">{odds(r.analysis!.price)}</span>
                      <ConfidenceBadge c={r.analysis!.confidence} size="xs" />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-3">Brak innych typów z oceną HIGH lub MODERATE na pozostałą część dnia.</p>
          )}
          <p className="mt-4 text-[0.75rem] leading-relaxed text-ink-3">
            Typy HIGH spoza kuponów to te, których nie dało się połączyć w kupon zgodny z regułami (np. u jednego bukmachera lub bez powtórzeń). MODERATE nie trafiają na kupony.
          </p>
        </div>

        <div className="space-y-6">
          <div className="card p-5 sm:p-6">
            <SectionTitle aside={<Link href="/performance" className="press hover:text-ink">Szczegóły</Link>}>Ostatnie 30 dni</SectionTitle>
            <div className="flex items-end justify-between gap-4">
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3">
                <div>
                  <dt className="text-[0.72rem] text-ink-3">Trafność kuponów</dt>
                  <dd className="num text-xl font-light text-ink">{pct(form.summary.hitRate)}</dd>
                </div>
                <div>
                  <dt className="text-[0.72rem] text-ink-3">Yield (po podatku)</dt>
                  <dd className="num text-xl font-light text-ink">{signedPct(form.summary.yield)}</dd>
                </div>
                <div>
                  <dt className="text-[0.72rem] text-ink-3">Trafność typów</dt>
                  <dd className="num text-xl font-light text-ink">{pct(form.picks.hitRate)}</dd>
                </div>
                <div>
                  <dt className="text-[0.72rem] text-ink-3">Wynik</dt>
                  <dd className="num text-xl font-light text-ink">{units(form.summary.profit)}</dd>
                </div>
              </dl>
              <div className="h-16 w-32 shrink-0">
                <Sparkline data={form.series.map((s) => s.profit)} />
              </div>
            </div>
            <p className="mt-4 text-[0.75rem] leading-relaxed text-ink-3">{form.verdict.text}</p>
          </div>

          <div className="card p-5 sm:p-6">
            <SectionTitle aside={run ? <span className="num">{run.finishedAt ? `${Math.max(0, Math.round((new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime()) / 100) / 10)} s` : ""}</span> : null}>Status silnika</SectionTitle>
            {run ? <PipelineSteps steps={run.steps.filter((s) => ["calendar", "odds", "stats", "coupons", "validation", "publish"].includes(s.key))} dense /> : <p className="text-sm text-ink-3">Brak przebiegów analizy.</p>}
          </div>
        </div>
      </section>
    </div>
  );
}

function couponHeadline(ako: number, short: number) {
  const a = ako ? `${ako} ${plural(ako, "kupon", "kupony", "kuponów")} AKO` : "";
  const b = short ? `${short} ${plural(short, "kupon krótki", "kupony krótkie", "kuponów krótkich")}` : "";
  return [a, b].filter(Boolean).join(" i ");
}
