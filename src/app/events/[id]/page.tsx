import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, BellRing, CircleSlash, ShieldAlert } from "lucide-react";
import { DataCoverageCard } from "@/components/analysis/coverage";
import { WhyThisPick } from "@/components/analysis/why";
import { OddsHistory } from "@/components/charts/odds-history";
import { SportIcon } from "@/components/sport-icon";
import { Callout, ConfidenceBadge, cx, DemoNotice, Pill, ResultBadge, SectionTitle } from "@/components/ui";
import { BOOKMAKER_LABEL, BOOKMAKERS, describePick, MARKET_LABEL, REJECTION_CODES, SPORT_LABEL, type Bookmaker, type RejectionCode } from "@/lib/domain";
import { odds, pct } from "@/lib/format";
import { formatMetric, SPORT_METRICS } from "@/lib/metrics";
import { formatDateShort, formatDateTime, relativeMinutes, warsawDate } from "@/lib/time";
import { couponsHref, eventIdFromSlug, eventsDayHref } from "@/lib/links";
import type { Fact } from "@/server/engine/context";
import type { SideDossier } from "@/server/providers/types";
import { eventDetail } from "@/server/queries";
import { eventsDayLinked, staticEventSlugs } from "@/server/static-pages";

export async function generateStaticParams() {
  return (await staticEventSlugs()).map((id) => ({ id }));
}

export async function generateMetadata({ params }: PageProps<"/events/[id]">): Promise<Metadata> {
  const d = await eventDetail(eventIdFromSlug((await params).id));
  return { title: d ? `${d.event.homeName} – ${d.event.awayName}` : "Wydarzenie" };
}

const LINEUP: Record<string, string> = { confirmed: "Składy potwierdzone", predicted: "Składy przewidywane", unknown: "Składy nieznane" };

export default async function EventPage({ params }: PageProps<"/events/[id]">) {
  const id = eventIdFromSlug((await params).id);
  const d = await eventDetail(id);
  if (!d) notFound();
  const { event: e, dossier, analysis: a } = d;
  const today = warsawDate();
  const started = new Date(e.startTime) <= new Date();
  const metrics = SPORT_METRICS[e.sport];
  const pickLabel = a?.market ? describePick(a.market, a.selection!, a.line, e.homeName, e.awayName, e.sport) : null;

  // Odds board: one row per market/selection/line, one column per bookmaker present.
  const books = BOOKMAKERS.filter((b) => d.quotes.some((q) => q.bookmaker === b));
  const boardKeys = [...new Map(d.quotes.map((q) => [`${q.market}|${q.selection}|${q.line ?? ""}`, q])).values()].sort(
    (x, y) => x.market.localeCompare(y.market) || (x.line ?? 0) - (y.line ?? 0) || x.selection.localeCompare(y.selection),
  );
  const history = [...new Map(d.history.map((h) => [h.fetchedAt, h.fetchedAt])).keys()].map((t) => {
    const at = d.history.filter((h) => h.fetchedAt === t);
    const prices = at.map((h) => h.price);
    return { t, price: at.find((h) => h.bookmaker === a?.bookmaker)?.price ?? null, range: [Math.min(...prices), Math.max(...prices)] as [number, number] };
  });

  const facts = a?.detail.facts ?? [];
  const risks = facts.filter((f) => a?.detail.risks.includes(f.id));

  return (
    <div className="space-y-8">
      <div className="rise">
        <Link href={e.slateDate && eventsDayLinked(e.slateDate) ? eventsDayHref(e.slateDate, today) : "/events"} className="press mb-5 inline-flex items-center gap-1.5 text-sm text-ink-3 hover:text-ink">
          <ArrowLeft className="size-4" /> Wydarzenia
        </Link>
        <div className="flex flex-wrap items-center gap-2 text-[0.8rem] text-ink-3">
          <span className="inline-flex items-center gap-1.5">
            <SportIcon sport={e.sport} size={14} /> {SPORT_LABEL[e.sport]}
          </span>
          <span>·</span>
          <span>
            {e.competitionName}
            {e.country ? `, ${e.country}` : ""}
          </span>
          {e.tier ? <Pill>{e.tier >= 3 ? "niższa liga" : `poziom ${e.tier}`}</Pill> : null}
          {e.isFriendly ? <Pill tone="warn">towarzyski</Pill> : null}
          {e.isDemo ? <Pill tone="warn">DEMO</Pill> : null}
        </div>
        <h1 className="mt-2 text-[1.8rem] font-light leading-tight tracking-[-0.025em] text-ink sm:text-[2.4rem]">
          {e.homeName} <span className="text-ink-3">–</span> {e.awayName}
        </h1>
        <p className="mt-2 text-sm text-ink-3">
          <span className="num text-ink-2">{formatDateTime(e.startTime)}</span> · {e.status === "finished" ? "zakończone" : started ? "rozpoczęte" : relativeMinutes(e.startTime)}
          {d.pick?.finalScore ? ` · wynik ${d.pick.finalScore}` : ""}
          {dossier?.context.surface ? ` · nawierzchnia: ${dossier.context.surface}` : ""}
          {dossier?.context.stage ? ` · ${dossier.context.stage}` : ""}
        </p>
      </div>

      {e.isDemo ? <DemoNotice compact /> : null}

      <section className="rise rise-1 card p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {a ? <ConfidenceBadge c={a.confidence} /> : <Pill>Bez analizy</Pill>}
              {d.pick ? (
                <Link href={couponsHref(d.pick.slateDate, today)} className="press rounded-full bg-lime px-2.5 py-0.5 text-[0.72rem] font-semibold text-lime-ink">
                  AKO #{d.pick.couponNumber}
                </Link>
              ) : null}
              {d.pick ? <ResultBadge r={d.pick.result as never} /> : null}
            </div>
            <h2 className="mt-3 text-xl font-light text-ink sm:text-2xl">{pickLabel ?? (a?.confidence === "REJECTED" ? "Wydarzenie odrzucone" : "Brak typu")}</h2>
            {a?.price ? (
              <p className="mt-1 text-sm text-ink-3">
                {MARKET_LABEL[a.market!]} · najlepszy kurs <span className="num text-ink">{odds(a.price)}</span> w {BOOKMAKER_LABEL[a.bookmaker!]}
                {d.pick && d.pick.bookmaker !== a.bookmaker ? ` · na kuponie ${odds(d.pick.price)} w ${BOOKMAKER_LABEL[d.pick.bookmaker as Bookmaker]}` : ""}
              </p>
            ) : null}
          </div>
          {a ? <p className="text-right text-[0.75rem] text-ink-3">Analiza z {formatDateTime(a.asOf)}</p> : null}
        </div>

        {a && a.confidence === "REJECTED" ? (
          <div className="mt-5 space-y-2">
            {a.rejectionCodes.map((c) => (
              <p key={c} className="flex items-start gap-2 text-sm text-ink-2">
                <CircleSlash className="mt-0.5 size-4 shrink-0 text-loss" aria-hidden />
                {REJECTION_CODES[c as RejectionCode] ?? c}
              </p>
            ))}
            {a.detail.reasons.map((r, i) => (
              <p key={i} className="pl-6 text-[0.85rem] text-ink-3">
                {r}
              </p>
            ))}
          </div>
        ) : null}
        {a && a.confidence !== "REJECTED" && a.confidence !== "HIGH" && a.detail.reasons.length ? (
          <p className="mt-4 text-[0.85rem] text-ink-3">Dlaczego nie HIGH: {a.detail.reasons.join(" ")}</p>
        ) : null}

        {a && a.market && a.confidence !== "REJECTED" ? (
          <div className="mt-6 border-t border-line pt-6">
            <h3 className="mb-4 text-sm font-medium text-ink">Dlaczego ten typ?</h3>
            <WhyThisPick
              narrative={a.narrative}
              narrativeSource={a.narrativeSource}
              detail={a.detail}
              modelProb={a.modelProb}
              marketProb={a.marketProb}
              blendedProb={a.blendedProb}
              ev={a.ev}
              dataQuality={a.dataQuality}
              pick={{ market: a.market, selection: a.selection!, line: a.line }}
              teams={{ home: e.homeName, away: e.awayName, sport: e.sport }}
            />
          </div>
        ) : null}
      </section>

      {d.pick?.checks.length ? (
        <section className="rise card p-5 sm:p-6">
          <SectionTitle>Weryfikacja przed startem</SectionTitle>
          <ul className="space-y-3">
            {d.pick.checks.map((c) => (
              <li key={c.id} className="text-sm">
                <p className="text-ink-2">
                  {formatDateTime(c.checkedAt)} · kurs {c.priceNow != null ? <span className="num text-ink">{odds(c.priceNow)}</span> : "niedostępny"} · {LINEUP[c.lineupStatus] ?? c.lineupStatus}
                </p>
                {c.alerts.map((al, i) => (
                  <p key={i} className="mt-1 flex items-start gap-2 text-[0.82rem] text-pending">
                    <BellRing className="mt-0.5 size-3.5 shrink-0" aria-hidden /> {al}
                  </p>
                ))}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[0.75rem] text-ink-3">Weryfikacja nie zmienia opublikowanego typu — zapisuje tylko alerty.</p>
        </section>
      ) : null}

      {a?.detail.coverage ? <DataCoverageCard coverage={a.detail.coverage} /> : null}

      {!dossier ? (
        a?.detail.coverage ? null : (
          <Callout tone="warn" title="Brak danych statystycznych">
            Niewystarczające dane do rekomendacji. Statystyki pobierane są tylko dla wydarzeń z kursem w przedziale — to wydarzenie odpadło wcześniej, zanim odpytano źródła statystyk.
          </Callout>
        )
      ) : (
        <>
          <section className="rise rise-2 card overflow-hidden">
            <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-4 border-b border-line px-5 py-5 sm:px-7">
              <SideHead name={e.homeName} side={dossier.home} form={a?.detail.form?.home} />
              <span className="pb-1 text-[0.75rem] text-ink-3">vs</span>
              <SideHead name={e.awayName} side={dossier.away} form={a?.detail.form?.away} right />
            </div>
            <div className="px-5 py-5 sm:px-7">
              <SectionTitle aside={`próba: ${dossier.home.sample} / ${dossier.away.sample} meczów`}>Statystyki zaawansowane — {SPORT_LABEL[e.sport]}</SectionTitle>
              <ul className="space-y-3">
                {metrics
                  .filter((m) => dossier.home.metrics[m.key] != null || dossier.away.metrics[m.key] != null)
                  .map((m) => {
                    const h = dossier.home.metrics[m.key];
                    const w = dossier.away.metrics[m.key];
                    const hb = h != null && w != null && (m.better === "high" ? h > w : h < w);
                    const ab = h != null && w != null && (m.better === "high" ? w > h : w < h);
                    const total = Math.abs(h ?? 0) + Math.abs(w ?? 0) || 1;
                    return (
                      <li key={m.key}>
                        <div className="grid grid-cols-[1fr_auto_1fr] items-baseline gap-3 text-[0.85rem]">
                          <span className={cx("num", hb ? "text-ink" : "text-ink-3")}>{formatMetric(m, h)}</span>
                          <span className="text-center text-[0.75rem] text-ink-3">
                            {m.label}
                            {m.model ? <span className="ml-1 text-lime" title="Wejście modelu">•</span> : null}
                          </span>
                          <span className={cx("num text-right", ab ? "text-ink" : "text-ink-3")}>{formatMetric(m, w)}</span>
                        </div>
                        <div className="mt-1 flex h-1 gap-0.5 overflow-hidden rounded-full">
                          <span className={cx("rounded-l-full", hb ? "bg-lime" : "bg-surface-3")} style={{ width: `${(Math.abs(h ?? 0) / total) * 100}%` }} />
                          <span className={cx("rounded-r-full", ab ? "bg-lime" : "bg-surface-3")} style={{ width: `${(Math.abs(w ?? 0) / total) * 100}%` }} />
                        </div>
                      </li>
                    );
                  })}
              </ul>
              <p className="mt-4 text-[0.72rem] text-ink-3">
                <span className="text-lime">•</span> wejście modelu. Wartości sezonowe łączone z ostatnimi meczami ważonymi siłą rywali. Źródła: {dossier.sources.join(", ")} · pobrano {relativeMinutes(dossier.fetchedAt)}.
              </p>
            </div>
          </section>

          <section className="rise grid gap-6 lg:grid-cols-2">
            {(["home", "away"] as const).map((s) => (
              <div key={s} className="card p-5 sm:p-6">
                <SectionTitle aside="ostatnie mecze">{s === "home" ? e.homeName : e.awayName}</SectionTitle>
                <RecentTable side={dossier[s]} />
              </div>
            ))}
          </section>

          <section className="rise grid gap-6 lg:grid-cols-2">
            <div className="card p-5 sm:p-6">
              <SectionTitle>Bezpośrednie mecze (H2H)</SectionTitle>
              {dossier.h2h && dossier.h2h.length ? (
                <ul className="divide-y divide-line/60">
                  {dossier.h2h.map((m, i) => (
                    <li key={i} className="flex items-center justify-between gap-3 py-2 text-[0.85rem]">
                      <span className="num w-20 shrink-0 text-ink-3">{formatDateShort(m.date.slice(0, 10))}</span>
                      <span className="min-w-0 flex-1 truncate text-ink-2">{m.homeName} (gosp.)</span>
                      <span className="num text-ink">
                        {m.homeScore}:{m.awayScore}
                      </span>
                      <span className="w-20 text-right text-[0.75rem] text-ink-3">{m.winner === "draw" ? "remis" : m.winner === "home" ? e.homeName.split(" ")[0] : e.awayName.split(" ")[0]}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-ink-3">Brak bezpośrednich meczów w dostępnych danych.</p>
              )}
              <p className="mt-3 text-[0.72rem] text-ink-3">Starsze mecze ważone są coraz słabiej (połowa wagi co 1,5 roku).</p>
            </div>
            <div className="card p-5 sm:p-6">
              <SectionTitle aside={LINEUP[dossier.lineups.status]}>Kadra i absencje</SectionTitle>
              {(["home", "away"] as const).map((s) => (
                <div key={s} className="mb-4 last:mb-0">
                  <p className="mb-1.5 text-[0.8rem] text-ink-3">{s === "home" ? e.homeName : e.awayName}</p>
                  {dossier[s].absences === null ? (
                    <p className="text-sm text-pending">Brak potwierdzonych informacji o kontuzjach</p>
                  ) : dossier[s].absences!.length === 0 ? (
                    <p className="text-sm text-ink-2">Źródło nie zgłasza nieobecności.</p>
                  ) : (
                    <ul className="space-y-1">
                      {dossier[s].absences!.map((ab, i) => (
                        <li key={i} className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                          <span className="text-ink-2">
                            {ab.player} <span className="text-ink-3">· {ab.role}</span>
                          </span>
                          <span className="text-[0.75rem] text-ink-3">
                            {ab.status === "out" ? "nie zagra" : "niepewny"} · {ab.reason === "injury" ? "kontuzja" : ab.reason === "suspension" ? "zawieszenie" : ab.reason === "illness" ? "choroba" : "inne"} · udział {pct(ab.importance)}
                            {ab.confirmed ? "" : " · niepotwierdzone"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
              {dossier.context.weather ? (
                <p className="mt-4 border-t border-line pt-3 text-[0.8rem] text-ink-3">
                  Pogoda: {dossier.context.weather.condition}, wiatr {dossier.context.weather.windKmh} km/h, opady {dossier.context.weather.precipitationMm} mm
                </p>
              ) : null}
            </div>
          </section>
        </>
      )}

      {a?.detail.expected.length ? (
        <section className="rise card p-5 sm:p-6">
          <SectionTitle aside={a.detail.method ?? undefined}>Oczekiwania modelu</SectionTitle>
          <dl className="grid gap-4 sm:grid-cols-3">
            {a.detail.expected.map((x) => (
              <div key={x.label} className="rounded-xl border border-line bg-surface/50 px-4 py-3">
                <dt className="text-[0.75rem] text-ink-3">{x.label}</dt>
                <dd className="num mt-1 flex justify-between text-ink">
                  <span>{x.fmt === "pct" ? pct(x.home, 1) : x.home.toFixed(x.fmt === "dec2" ? 2 : 1).replace(".", ",")}</span>
                  <span className="text-ink-3">:</span>
                  <span>{x.fmt === "pct" ? pct(x.away, 1) : x.away.toFixed(x.fmt === "dec2" ? 2 : 1).replace(".", ",")}</span>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}

      {risks.length || facts.length ? (
        <section className="rise grid gap-6 lg:grid-cols-2">
          <div className="card p-5 sm:p-6">
            <SectionTitle>Ryzyka</SectionTitle>
            {risks.length ? <FactList facts={risks} risk /> : <p className="text-sm text-ink-3">Brak istotnych sygnałów przeciw wybranej stronie.</p>}
          </div>
          <div className="card p-5 sm:p-6">
            <SectionTitle aside={`${facts.length} faktów`}>Kontekst</SectionTitle>
            <FactList facts={facts.filter((f) => !a?.detail.risks.includes(f.id)).slice(0, 10)} />
          </div>
        </section>
      ) : null}

      <section className="rise card p-5 sm:p-6">
        <SectionTitle aside={d.quotesAt ? `pobrano ${formatDateTime(d.quotesAt)}` : undefined}>Kursy bukmacherów</SectionTitle>
        {boardKeys.length ? (
          <div className="-mx-5 overflow-x-auto px-5 sm:-mx-6 sm:px-6">
            <table className="w-full min-w-[640px] text-[0.82rem]">
              <thead>
                <tr className="text-left text-[0.72rem] text-ink-3">
                  <th className="py-2 pr-4 font-normal">Rynek</th>
                  {books.map((b) => (
                    <th key={b} className="px-2 py-2 text-right font-normal">
                      {BOOKMAKER_LABEL[b]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="num">
                {boardKeys.map((k) => {
                  const row = d.quotes.filter((q) => q.market === k.market && q.selection === k.selection && (q.line ?? null) === (k.line ?? null));
                  const best = Math.max(...row.filter((q) => q.available).map((q) => q.price));
                  const chosen = a && a.market === k.market && a.selection === k.selection && (a.line ?? null) === (k.line ?? null);
                  return (
                    <tr key={`${k.market}${k.selection}${k.line}`} className={cx("border-t border-line/60", chosen && "bg-lime-dim")}>
                      <td className="py-2 pr-4 font-sans text-ink-2">{describePick(k.market, k.selection, k.line, e.homeName, e.awayName, e.sport)}</td>
                      {books.map((b) => {
                        const q = row.find((x) => x.bookmaker === b);
                        return (
                          <td key={b} className={cx("px-2 py-2 text-right", !q ? "text-ink-3/40" : !q.available ? "text-ink-3 line-through" : q.price === best ? "text-ink" : "text-ink-3")} title={q ? `aktualizacja ${formatDateTime(q.lastUpdate)}` : undefined}>
                            {q ? odds(q.price) : "—"}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-ink-3">Nie można zweryfikować aktualnego kursu — brak notowań dla tego wydarzenia.</p>
        )}
        <p className="mt-3 text-[0.72rem] text-ink-3">Przekreślone — rynek zawieszony. Najechanie pokazuje czas ostatniej aktualizacji kursu u bukmachera.</p>
        {a?.bookmaker && history.length ? (
          <div className="mt-6">
            <p className="mb-2 text-[0.8rem] text-ink-2">
              Historia kursu: {pickLabel} · {BOOKMAKER_LABEL[a.bookmaker]} na tle zakresu rynku
            </p>
            <div className="h-48">
              <OddsHistory points={history} bookmakerLabel={BOOKMAKER_LABEL[a.bookmaker]} />
            </div>
          </div>
        ) : null}
      </section>

      {d.runs.length > 1 ? (
        <section className="rise card p-5 sm:p-6">
          <SectionTitle>Historia ocen tego wydarzenia</SectionTitle>
          <ul className="divide-y divide-line/60">
            {d.runs.map((r) => (
              <li key={r.runId} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="text-ink-2">
                  {formatDateTime(r.asOf)} <span className="text-ink-3">· {r.trigger}</span>
                </span>
                <span className="flex items-center gap-2">
                  <span className="num text-ink-3">{odds(r.price)}</span>
                  <ConfidenceBadge c={r.confidence} size="xs" />
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function SideHead({ name, side, form, right }: { name: string; side: SideDossier; form?: { string: string; raw: number | null; adjusted: number | null } | null; right?: boolean }) {
  return (
    <div className={cx("min-w-0", right && "text-right")}>
      <p className="truncate text-base text-ink">{name}</p>
      {form?.string ? (
        <p className={cx("mt-1.5 flex gap-1", right && "justify-end")} aria-label={`Forma: ${form.string}`}>
          {form.string.split("").map((c, i) => (
            <span key={i} className={cx("flex size-5 items-center justify-center rounded-md text-[0.62rem] font-semibold", c === "W" ? "bg-win/20 text-win" : c === "L" ? "bg-loss/15 text-loss" : "bg-surface-3 text-ink-2")}>
              {c === "W" ? "W" : c === "L" ? "P" : "R"}
            </span>
          ))}
        </p>
      ) : null}
      <p className="num mt-1.5 text-[0.75rem] text-ink-3">
        {side.standing ? `${side.standing.position}. miejsce / ${side.standing.of} · ` : ""}
        {side.restDays != null ? `odpoczynek ${side.restDays} dni` : "odpoczynek ?"}
        {side.matchesLast14d != null ? ` · ${side.matchesLast14d} meczów w 14 dni` : ""}
      </p>
    </div>
  );
}

function RecentTable({ side }: { side: SideDossier }) {
  if (!side.recent.length) return <p className="text-sm text-ink-3">Brak danych o ostatnich meczach.</p>;
  return (
    <ul className="divide-y divide-line/60">
      {side.recent.slice(0, 8).map((m, i) => {
        const res = m.scored > m.conceded ? "W" : m.scored < m.conceded ? "L" : "D";
        return (
          <li key={i} className="grid grid-cols-[64px_minmax(0,1fr)_auto_52px] items-center gap-3 py-2 text-[0.83rem]">
            <span className="num text-ink-3">{formatDateShort(m.date.slice(0, 10))}</span>
            <span className="truncate text-ink-2">
              <span className="text-ink-3">{m.home ? "D" : "W"} ·</span> {m.opponent}
            </span>
            <span className={cx("num", res === "W" ? "text-win" : res === "L" ? "text-loss" : "text-ink-2")}>
              {m.scored}:{m.conceded}
            </span>
            <span className="num text-right text-[0.72rem] text-ink-3" title="Siła rywala (0–1)">
              {m.opponentStrength != null ? m.opponentStrength.toFixed(2).replace(".", ",") : "—"}
            </span>
          </li>
        );
      })}
      <li className="pt-2 text-[0.7rem] text-ink-3">D — dom, W — wyjazd · ostatnia kolumna: siła rywala (0–1)</li>
    </ul>
  );
}

function FactList({ facts, risk }: { facts: Fact[]; risk?: boolean }) {
  return (
    <ul className="space-y-3">
      {facts.map((f) => (
        <li key={f.id} className="flex gap-3">
          {risk ? (
            <ShieldAlert className={cx("mt-0.5 size-4 shrink-0", f.severity === "red" ? "text-loss" : "text-pending")} aria-hidden />
          ) : (
            <span className="mt-2 size-1.5 shrink-0 rounded-full bg-ink-3" aria-hidden />
          )}
          <div className="min-w-0">
            <p className="text-[0.85rem] text-ink">{f.title}</p>
            <p className="text-[0.82rem] leading-relaxed text-ink-3">{f.text}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}
