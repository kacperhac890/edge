import Link from "next/link";
import { CalendarX2 } from "lucide-react";
import { CouponCard } from "@/components/coupon/coupon-card";
import { DateNav } from "@/components/date-nav";
import { Callout, DemoNotice, EmptyState, PageHeader, ResultBadge, SectionTitle } from "@/components/ui";
import { addDays, ANALYSIS_DAYS_AHEAD, formatDateShort, warsawDate } from "@/lib/time";
import { couponsHref } from "@/lib/links";
import { odds, plural } from "@/lib/format";
import { appMode } from "@/server/env";
import { couponsFor, latestRun } from "@/server/queries";
import { loadSettings } from "@/server/settings";

export async function CouponsView({ date, minDate }: { date: string; minDate?: string }) {
  const today = warsawDate();
  const [coupons, run, recent, settings] = await Promise.all([couponsFor({ date }), latestRun(date), couponsFor({ from: addDays(date, -13), to: addDays(date, -1) }), loadSettings()]);
  const notes = [run?.steps.find((s) => s.key === "coupons")?.detail, run?.steps.find((s) => s.key === "coupons-short")?.detail].filter(Boolean).join(" · ") || undefined;
  const byDay = [...new Set(recent.map((c) => c.slateDate))];
  return (
    <div className="space-y-8">
      <PageHeader
        title="Kupony AKO"
        sub={`${coupons.length} ${plural(coupons.length, "kupon", "kupony", "kuponów")} · AKO: ${settings.minLegs === settings.maxLegs ? settings.maxLegs : `${settings.minLegs}–${settings.maxLegs}`} zdarzenia po ${odds(settings.legOddsMin)}–${odds(settings.legOddsMax)}, kupon ${odds(settings.couponOddsMin)}–${odds(settings.couponOddsMax)}${settings.shortEnabled ? ` · krótkie: 2–${settings.shortMaxLegs} zdarzenia ${odds(settings.shortLegOddsMin)}–${odds(settings.shortLegOddsMax)}, kupon ${odds(settings.shortCouponOddsMin)}–${odds(settings.shortCouponOddsMax)}` : ""} · każde wydarzenie najwyżej raz dziennie`}
        actions={<DateNav date={date} href={(d) => couponsHref(d, today)} maxFuture={ANALYSIS_DAYS_AHEAD} minDate={minDate} />}
      />
      {appMode() === "DEMO" ? <DemoNotice compact /> : null}
      {coupons.length ? (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-2 2xl:grid-cols-3">
          {coupons.map((c) => (
            <CouponCard key={c.id} c={c} />
          ))}
        </div>
      ) : (
        <EmptyState icon={<CalendarX2 className="size-6" />} title="Brak rekomendacji na ten dzień">
          {run ? notes ?? "Niewystarczające dane do rekomendacji." : "Dla tego dnia nie uruchomiono analizy."} EDGE nie dobiera słabszych zdarzeń, żeby osiągnąć kurs.
        </EmptyState>
      )}

      {coupons.length ? (
        <Callout tone="info" title="Jak czytać kupon">
          Szacowana szansa kuponu to iloczyn ocen poszczególnych zdarzeń — estymacja modelu, nie gwarancja. Kupony są zapisywane w chwili publikacji i nigdy nie są zmieniane; zmiany kursu lub składów przed startem pojawiają się jako alerty.
        </Callout>
      ) : null}

      <section>
        <SectionTitle aside={<Link href="/history" className="press hover:text-ink">Pełna historia</Link>}>Poprzednie dni</SectionTitle>
        {byDay.length ? (
          <div className="card divide-y divide-line/60">
            {byDay.map((d) => (
              <Link key={d} href={couponsHref(d, today)} className="row-hover flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <span className="num text-sm text-ink-2">{formatDateShort(d)}</span>
                <span className="flex flex-wrap items-center gap-2">
                  {recent
                    .filter((c) => c.slateDate === d)
                    .map((c) => (
                      <span key={c.id} className="flex items-center gap-2">
                        <span className="num text-[0.8rem] text-ink-3">{c.kind === "short" ? "Krótki " : ""}#{c.number} · {odds(c.totalOdds)}</span>
                        <ResultBadge r={c.status} short />
                      </span>
                    ))}
                </span>
              </Link>
            ))}
          </div>
        ) : (
          <p className="text-sm text-ink-3">Brak kuponów w ostatnich dwóch tygodniach.</p>
        )}
      </section>
    </div>
  );
}
