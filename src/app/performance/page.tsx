import type { Metadata } from "next";
import Link from "next/link";
import { CalibrationChart } from "@/components/charts/calibration-chart";
import { ProfitChart } from "@/components/charts/profit-chart";
import { Callout, cx, DemoNotice, EmptyState, PageHeader, SectionTitle } from "@/components/ui";
import { SPORT_LABEL, SPORTS, type Sport } from "@/lib/domain";
import { num, odds, pct, signedPct, units } from "@/lib/format";
import type { Breakdown } from "@/lib/performance";
import { performance } from "@/server/queries";

export const metadata: Metadata = { title: "Statystyki skuteczności" };

export default async function PerformancePage({ searchParams }: PageProps<"/performance">) {
  const sp = await searchParams;
  const tax = sp.tax !== "0";
  const sport = (typeof sp.sport === "string" && (SPORTS as readonly string[]).includes(sp.sport) ? sp.sport : "all") as Sport | "all";
  const p = await performance({ tax, sport });
  const s = p.summary;
  const q = (o: { tax?: boolean; sport?: string }) => {
    const t = o.tax ?? tax;
    const sp2 = o.sport ?? sport;
    const parts = [t ? null : "tax=0", sp2 !== "all" ? `sport=${sp2}` : null].filter(Boolean);
    return `/performance${parts.length ? `?${parts.join("&")}` : ""}`;
  };

  if (!s.coupons) {
    return (
      <div className="space-y-6">
        <PageHeader title="Statystyki skuteczności" />
        <EmptyState title="Brak rozliczonych kuponów">Statystyki pojawią się po rozliczeniu pierwszych rekomendacji.</EmptyState>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <PageHeader
        title="Statystyki skuteczności"
        sub={`Stawka ${num(p.settings.stake, 1)} j. na kupon · bankroll ${num(p.settings.bankroll)} j. · ${tax ? "po 12% podatku od stawki" : "bez podatku"}`}
        actions={
          <div className="flex flex-wrap gap-2">
            <div className="flex rounded-full border border-line bg-surface/60 p-1 text-[0.8rem]">
              <Link href={q({ tax: true })} className={cx("press rounded-full px-3 py-1.5", tax ? "bg-surface-3 text-ink" : "text-ink-3")}>
                Po podatku
              </Link>
              <Link href={q({ tax: false })} className={cx("press rounded-full px-3 py-1.5", !tax ? "bg-surface-3 text-ink" : "text-ink-3")}>
                Brutto
              </Link>
            </div>
          </div>
        }
      />
      {p.modes.includes("DEMO") ? <DemoNotice compact /> : null}

      <Callout tone={p.verdict.level === "ok" ? "info" : "warn"} title="Wielkość próby">
        {p.verdict.text}
        {p.couponCi ? ` Trafność kuponów: ${pct(s.hitRate, 1)} (95% przedział: ${pct(p.couponCi.lo)}–${pct(p.couponCi.hi)}).` : ""}
      </Callout>

      <section className="rise card p-5 sm:p-6">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-6 sm:grid-cols-3 2xl:grid-cols-6">
          <Kpi k="Kupony rozliczone" v={`${s.settled}`} sub={`${s.won} W · ${s.lost} P · ${s.voided} zwrot · ${s.pending} w grze`} />
          <Kpi k="Trafność kuponów" v={pct(s.hitRate, 1)} sub={`śr. kurs ${odds(s.avgOdds)} → próg ${pct(s.avgOdds ? 1 / (s.avgOdds * (tax ? 0.88 : 1)) : null)}`} />
          <Kpi k="Wynik" v={units(s.profit)} tone={s.profit >= 0 ? "text-win" : "text-loss"} sub={`stawki ${num(s.staked, 1)} j.`} />
          <Kpi k="Yield" v={signedPct(s.yield)} sub="zysk / obrót" />
          <Kpi k="ROI" v={signedPct(s.roi)} sub="zysk / bankroll" />
          <Kpi k="Maks. obsunięcie" v={`${num(s.maxDrawdown, 1)} j.`} sub={`najdłuższa seria porażek: ${s.longestLosing}`} />
        </dl>
      </section>

      <section className="rise card p-5 sm:p-6">
        <SectionTitle aside={`${p.series.length} dni z rozliczonymi kuponami`}>Wynik narastająco (jednostki)</SectionTitle>
        <div className="h-64 sm:h-72">
          <ProfitChart data={p.series} />
        </div>
      </section>

      <section className="rise grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="card p-5 sm:p-6">
          <SectionTitle aside={`${p.calibration.n} typów`}>Kalibracja: przewidywane a zaobserwowane</SectionTitle>
          <div className="h-64">
            <CalibrationChart bins={p.calibration.bins} />
          </div>
          <p className="mt-3 text-[0.78rem] leading-relaxed text-ink-3">
            Punkty na przekątnej = dobrze skalibrowane oceny. Wielkość punktu = liczba typów. Brier score: <span className="num text-ink-2">{p.calibration.brier?.toFixed(4).replace(".", ",") ?? "—"}</span> (rynek: <span className="num text-ink-2">{p.calibration.brierMarket?.toFixed(4).replace(".", ",") ?? "—"}</span>, niżej = lepiej).
          </p>
        </div>
        <div className="card p-5 sm:p-6">
          <SectionTitle>Typy (pojedyncze zdarzenia)</SectionTitle>
          <dl className="grid grid-cols-2 gap-6">
            <Kpi k="Rozliczone typy" v={`${p.picks.graded}`} sub={`${p.picks.total} wszystkich`} />
            <Kpi k="Trafność typów" v={pct(p.picks.hitRate, 1)} sub={p.picks.ci ? `95%: ${pct(p.picks.ci.lo)}–${pct(p.picks.ci.hi)}` : ""} />
            <Kpi k="Średnia ocena" v={pct(p.picks.expected, 1)} sub="przewidywana trafność" />
            <Kpi k="Różnica" v={signedPct(p.picks.hitRate != null && p.picks.expected != null ? p.picks.hitRate - p.picks.expected : null)} sub="zaobserwowana − przewidywana" />
          </dl>
          <div className="mt-6 flex flex-wrap gap-1.5">
            <Link href={q({ sport: "all" })} className={cx("press rounded-full px-3 py-1 text-[0.78rem] ring-1 ring-inset", sport === "all" ? "bg-surface-3 text-ink ring-line-strong" : "text-ink-3 ring-line")}>
              Wszystkie
            </Link>
            {SPORTS.map((x) => (
              <Link key={x} href={q({ sport: x })} className={cx("press rounded-full px-3 py-1 text-[0.78rem] ring-1 ring-inset", sport === x ? "bg-surface-3 text-ink ring-line-strong" : "text-ink-3 ring-line")}>
                {SPORT_LABEL[x]}
              </Link>
            ))}
          </div>
          <p className="mt-3 text-[0.72rem] text-ink-3">Filtr dyscypliny dotyczy kalibracji i tabel typów; kupony łączą dyscypliny, więc ich wynik jest zawsze łączny.</p>
        </div>
      </section>

      <section className="rise grid gap-6 lg:grid-cols-2">
        <BreakdownTable title="Według dyscypliny" rows={p.bySport} />
        <BreakdownTable title="Według rynku" rows={p.byMarket} />
        <BreakdownTable title="Według bukmachera" rows={p.byBookmaker} />
        <BreakdownTable title="Według przedziału kursu" rows={p.byOdds} />
      </section>
      <p className="text-[0.72rem] leading-relaxed text-ink-3">
        „Yield pojedynczo” to wynik stawiania każdego typu osobno za 1 j. — pozwala ocenić jakość typów niezależnie od wariancji kuponów. Grupy poniżej 30 typów są wyszarzone: za mała próba na wnioski.
      </p>
    </div>
  );
}

function Kpi({ k, v, sub, tone }: { k: string; v: string; sub?: string; tone?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[0.75rem] text-ink-3">{k}</dt>
      <dd className={cx("num mt-1 text-[1.6rem] font-extralight leading-none tracking-[-0.02em]", tone ?? "text-ink")}>{v}</dd>
      {sub ? <p className="mt-1.5 text-[0.72rem] text-ink-3">{sub}</p> : null}
    </div>
  );
}

function BreakdownTable({ title, rows }: { title: string; rows: Breakdown[] }) {
  return (
    <div className="card overflow-x-auto p-5 sm:p-6">
      <SectionTitle>{title}</SectionTitle>
      {rows.length ? (
        <table className="w-full min-w-[460px] text-[0.82rem]">
          <thead className="text-left text-[0.7rem] text-ink-3">
            <tr>
              <th className="py-2 font-normal" />
              <th className="py-2 text-right font-normal">Typy</th>
              <th className="py-2 text-right font-normal">Trafność</th>
              <th className="py-2 text-right font-normal">Oczekiwana</th>
              <th className="py-2 text-right font-normal">Śr. kurs</th>
              <th className="py-2 text-right font-normal">Yield pojedynczo</th>
            </tr>
          </thead>
          <tbody className="num">
            {rows.map((r) => (
              <tr key={r.key} className={cx("border-t border-line/60", r.n < 30 && "opacity-55")}>
                <td className="py-2 pr-2 font-sans text-ink-2">{r.label}</td>
                <td className="py-2 text-right text-ink-2">{r.n}</td>
                <td className="py-2 text-right text-ink">{pct(r.hitRate, 1)}</td>
                <td className="py-2 text-right text-ink-3">{pct(r.expected, 1)}</td>
                <td className="py-2 text-right text-ink-2">{odds(r.avgPrice)}</td>
                <td className={cx("py-2 text-right", (r.singlesYield ?? 0) >= 0 ? "text-win" : "text-loss")}>{signedPct(r.singlesYield)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-sm text-ink-3">Brak rozliczonych typów.</p>
      )}
    </div>
  );
}
