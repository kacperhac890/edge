import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { PipelineSteps } from "@/components/dashboard/pipeline-steps";
import { SportIcon } from "@/components/sport-icon";
import { ConfidenceBadge, cx, DemoNotice, EmptyState, PageHeader, Pill, SectionTitle } from "@/components/ui";
import { describePick, REJECTION_CODES, SPORT_LABEL, SPORTS, type Confidence, type RejectionCode } from "@/lib/domain";
import { odds, pct, signedPct } from "@/lib/format";
import { formatDateLong, formatDateTime, formatTime, warsawDate } from "@/lib/time";
import { eventHref, eventLinked, HOW_TO_ANALYSE } from "@/lib/links";

/** A link when the event has a page; plain text otherwise (static snapshot). */
function EventLink({ linked, href, className, children }: { linked: boolean; href: string; className: string; children: React.ReactNode }) {
  return linked ? (
    <Link prefetch={false} href={href} className={className}>
      {children}
    </Link>
  ) : (
    <span className="block">{children}</span>
  );
}
import { latestRun, runAnalyses, runById, type RunAnalysisRow } from "@/server/queries";

const METHODS: Array<[string, string]> = [
  ["Piłka nożna", "Poisson z korektą Dixona–Colesa na xG/xGA ważonych siłą rywali; przewaga własnego boiska."],
  ["Koszykówka", "Rozkład normalny marginesu i sumy punktów z ORtg/DRtg i tempa."],
  ["Tenis", "Łańcuch Markowa punkt → gem → set → mecz z % punktów przy serwisie i returnie."],
  ["Siatkówka, tenis stołowy, badminton", "Programowanie dynamiczne „rally-point” (do 25/15, 11, 21) z % wygranych punktów."],
  ["Hokej", "Poisson na xGF/60 i xGA/60 z korektą GSAx bramkarza; rynki w czasie regulaminowym."],
  ["Piłka ręczna, rugby", "Rozkład normalny marginesu z bramek/punktów i tempa."],
  ["Baseball", "Poisson runów z korektą FIP startującego miotacza."],
  ["Krykiet", "Model Elo."],
];

/** The given run, or the latest one for today (else the latest at all). */
export async function AnalysisView({ runId }: { runId?: number }) {
  const run = runId ? await runById(runId) : (await latestRun(warsawDate())) ?? (await latestRun());
  if (!run) {
    return (
      <div className="space-y-6">
        <PageHeader title="Analiza AI" />
        <EmptyState title="Brak przebiegów analizy">{HOW_TO_ANALYSE}</EmptyState>
      </div>
    );
  }
  const rows = await runAnalyses(run.id);
  const c = run.counts;
  const codes = new Map<string, number>();
  for (const r of rows) for (const k of r.codes) codes.set(k, (codes.get(k) ?? 0) + 1);
  const codeList = [...codes.entries()].sort((a, b) => b[1] - a[1]);
  const maxCode = Math.max(1, ...codeList.map((x) => x[1]));
  const passedPrefilter = rows.filter((r) => r.stage !== "prefilter").length;
  const funnel = [
    { k: "Wydarzenia w terminarzu", v: rows.length },
    { k: "Po prefiltrze (kurs w przedziale, czas, aktualność)", v: passedPrefilter },
    { k: "Po ocenie ryzyka", v: rows.filter((r) => r.confidence !== "REJECTED").length },
    { k: "HIGH — dopuszczone na kupony", v: c?.high ?? 0 },
    { k: "Na kuponach", v: rows.filter((r) => r.stage === "selected").length },
  ];
  const sports = SPORTS.filter((s) => rows.some((r) => r.sport === s));
  const groups: Array<{ c: Confidence; title: string; note: string }> = [
    { c: "HIGH", title: "HIGH", note: "Spełniają wszystkie progi jakości danych, wartości i zgodności z rynkiem." },
    { c: "MODERATE", title: "MODERATE", note: "Sensowne, ale z ostrzeżeniami lub słabszym wsparciem w danych — nie trafiają na kupony." },
    { c: "LOW", title: "LOW", note: "Model i dane nie dają wystarczającej przewagi." },
  ];

  return (
    <div className="space-y-8">
      <PageHeader
        title="Analiza AI"
        sub={
          <>
            Przebieg #{run.id} · <span className="first-letter:uppercase">{formatDateLong(run.slateDate)}</span> · stan danych z {formatTime(run.asOf)} · {run.trigger === "manual" ? "uruchomiony ręcznie" : run.trigger === "backfill" ? "odtworzony (historia)" : "harmonogram"} · {run.mode}
          </>
        }
        actions={
          <Link href="/history" className="press rounded-full border border-line px-4 py-2 text-sm text-ink-2 hover:border-line-strong">
            Wszystkie przebiegi
          </Link>
        }
      />
      {run.mode === "DEMO" ? <DemoNotice compact /> : null}
      {run.error ? <p className="rounded-xl border border-loss/30 bg-loss/10 px-4 py-3 text-sm text-loss">Błąd przebiegu: {run.error}</p> : null}

      <section className="rise grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="card p-5 sm:p-6">
          <SectionTitle aside={run.finishedAt ? `${((new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime()) / 1000).toFixed(1).replace(".", ",")} s` : "w toku"}>Przebieg</SectionTitle>
          <PipelineSteps steps={run.steps} />
        </div>
        <div className="space-y-6">
          <div className="card p-5 sm:p-6">
            <SectionTitle>Lejek selekcji</SectionTitle>
            <ul className="space-y-3">
              {funnel.map((f, i) => (
                <li key={f.k}>
                  <div className="flex items-baseline justify-between gap-3 text-[0.82rem]">
                    <span className="text-ink-2">{f.k}</span>
                    <span className="num text-ink">{f.v}</span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-3">
                    <div className={cx("h-full rounded-full", i >= 3 ? "bg-lime" : "bg-ink-2/70")} style={{ width: `${(f.v / Math.max(1, funnel[0].v)) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          </div>
          <div className="card p-5 sm:p-6">
            <SectionTitle aside="liczba wydarzeń">Powody odrzuceń</SectionTitle>
            {codeList.length ? (
              <ul className="space-y-2.5">
                {codeList.map(([k, v]) => (
                  <li key={k} className="grid grid-cols-[minmax(0,1fr)_110px_28px] items-center gap-3 text-[0.82rem]">
                    <span className="truncate text-ink-2" title={k}>
                      {REJECTION_CODES[k as RejectionCode] ?? k}
                    </span>
                    <span className="h-1.5 overflow-hidden rounded-full bg-surface-3">
                      <span className="block h-full rounded-full bg-loss/70" style={{ width: `${(v / maxCode) * 100}%` }} />
                    </span>
                    <span className="num text-right text-ink">{v}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-ink-3">Brak odrzuceń.</p>
            )}
          </div>
        </div>
      </section>

      <section className="rise card overflow-x-auto p-5 sm:p-6">
        <SectionTitle>Dyscypliny</SectionTitle>
        <table className="w-full min-w-[520px] text-[0.83rem]">
          <thead className="text-left text-[0.72rem] text-ink-3">
            <tr>
              <th className="py-2 font-normal">Dyscyplina</th>
              <th className="py-2 text-right font-normal">Wydarzenia</th>
              <th className="py-2 text-right font-normal">Przeanalizowane</th>
              <th className="py-2 text-right font-normal">HIGH</th>
              <th className="py-2 text-right font-normal">MODERATE</th>
              <th className="py-2 text-right font-normal">Na kuponach</th>
            </tr>
          </thead>
          <tbody className="num">
            {sports.map((s) => {
              const xs = rows.filter((r) => r.sport === s);
              return (
                <tr key={s} className="border-t border-line/60">
                  <td className="py-2 font-sans text-ink-2">
                    <span className="inline-flex items-center gap-2">
                      <SportIcon sport={s} size={14} /> {SPORT_LABEL[s]}
                    </span>
                  </td>
                  <td className="py-2 text-right text-ink-2">{xs.length}</td>
                  <td className="py-2 text-right text-ink-2">{xs.filter((r) => r.stage !== "prefilter").length}</td>
                  <td className="py-2 text-right text-ink">{xs.filter((r) => r.confidence === "HIGH").length}</td>
                  <td className="py-2 text-right text-ink-2">{xs.filter((r) => r.confidence === "MODERATE").length}</td>
                  <td className="py-2 text-right text-lime">{xs.filter((r) => r.stage === "selected").length || <span className="text-ink-3">0</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      {groups.map((g) => {
        const xs = rows.filter((r) => r.confidence === g.c).sort((a, b) => (b.ev ?? 0) - (a.ev ?? 0));
        return (
          <details key={g.c} className="rise card group overflow-hidden" open={g.c === "HIGH"}>
            <summary className="press flex cursor-pointer items-center justify-between gap-4 px-5 py-4 sm:px-6">
              <span className="flex items-center gap-3">
                <ConfidenceBadge c={g.c} />
                <span className="num text-sm text-ink">{xs.length}</span>
                <span className="hidden text-[0.8rem] text-ink-3 sm:inline">{g.note}</span>
              </span>
              <ChevronDown className="size-4 text-ink-3 transition-transform duration-200 group-open:rotate-180" aria-hidden />
            </summary>
            {xs.length ? <AnalysisRows rows={xs} /> : <p className="px-6 pb-5 text-sm text-ink-3">Brak.</p>}
          </details>
        );
      })}

      <section className="rise grid gap-6 lg:grid-cols-2">
        <div className="card p-5 sm:p-6">
          <SectionTitle>Jak powstaje ocena</SectionTitle>
          <ol className="space-y-3 text-[0.85rem] leading-relaxed text-ink-2">
            <li>
              <span className="text-ink">1. Kod liczy statystyki</span> — forma ważona siłą rywali, metryki zaawansowane dyscypliny, H2H z zanikiem wagi, absencje, zmęczenie, kontekst.
            </li>
            <li>
              <span className="text-ink">2. Model szacuje prawdopodobieństwo</span> — osobny dla każdej dyscypliny; kursy bez marży (metoda potęgowa) dają ocenę rynku.
            </li>
            <li>
              <span className="text-ink">3. Ocena łączna</span> — model i rynek łączone w skali logitowej; waga modelu rośnie z jakością danych. Duża rozbieżność z rynkiem oznacza odrzucenie, nie okazję.
            </li>
            <li>
              <span className="text-ink">4. AI tylko interpretuje</span> — Claude pisze uzasadnienie wyłącznie z arkusza faktów; strażnik odrzuca każdą liczbę spoza danych.
            </li>
            <li>
              <span className="text-ink">5. Walidator sprawdza kupon</span> — duplikaty, rynki, kursy, dostępność, korelację, daty i jakość — przed publikacją.
            </li>
          </ol>
        </div>
        <div className="card p-5 sm:p-6">
          <SectionTitle>Modele dyscyplin</SectionTitle>
          <dl className="space-y-2.5 text-[0.83rem]">
            {METHODS.map(([k, v]) => (
              <div key={k}>
                <dt className="text-ink">{k}</dt>
                <dd className="text-ink-3">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
      <p className="text-[0.72rem] text-ink-3">Przebieg zapisany {formatDateTime(run.startedAt)}. Wyniki analizy są niezmienne — kolejne uruchomienia tworzą nowe przebiegi.</p>
    </div>
  );
}

function AnalysisRows({ rows }: { rows: RunAnalysisRow[] }) {
  return (
    <div className="overflow-x-auto border-t border-line">
      <table className="w-full min-w-[820px] text-[0.82rem]">
        <thead className="text-left text-[0.72rem] text-ink-3">
          <tr>
            <th className="px-5 py-2.5 font-normal sm:px-6">Wydarzenie</th>
            <th className="py-2.5 pr-3 font-normal">Typ</th>
            <th className="py-2.5 pr-3 text-right font-normal">Kurs</th>
            <th className="py-2.5 pr-3 text-right font-normal">Model</th>
            <th className="py-2.5 pr-3 text-right font-normal">Rynek</th>
            <th className="py-2.5 pr-3 text-right font-normal">Wartość</th>
            <th className="py-2.5 pr-3 text-right font-normal">Dane</th>
            <th className="py-2.5 pr-5 font-normal sm:pr-6">Uwagi</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="row-hover border-t border-line/60 align-top">
              <td className="px-5 py-2.5 sm:px-6">
                <EventLink linked={eventLinked(r)} href={eventHref(r.eventId)} className="block hover:underline hover:decoration-line-strong hover:underline-offset-4">
                  <span className="flex items-center gap-2 text-ink">
                    <SportIcon sport={r.sport} size={13} className="text-ink-3" />
                    {r.home} – {r.away}
                  </span>
                  <span className="text-[0.72rem] text-ink-3">
                    <span className="num">{formatTime(r.startTime)}</span> · {r.competition}
                  </span>
                </EventLink>
              </td>
              <td className="py-2.5 pr-3 text-ink-2">
                {r.market ? describePick(r.market, r.selection!, r.line, r.home, r.away, r.sport) : "—"}
                {r.stage === "selected" ? <Pill tone="lime" className="ml-2">kupon</Pill> : null}
              </td>
              <td className="num py-2.5 pr-3 text-right text-ink">{odds(r.price)}</td>
              <td className="num py-2.5 pr-3 text-right text-ink-2">{pct(r.modelProb, 1)}</td>
              <td className="num py-2.5 pr-3 text-right text-ink-2">{pct(r.marketProb, 1)}</td>
              <td className={cx("num py-2.5 pr-3 text-right", (r.ev ?? 0) >= 0 ? "text-win" : "text-ink-2")}>{signedPct(r.ev)}</td>
              <td className="num py-2.5 pr-3 text-right text-ink-2">{pct(r.dataQuality)}</td>
              <td className="max-w-[260px] py-2.5 pr-5 text-[0.75rem] text-ink-3 sm:pr-6">{r.reasons.length ? r.reasons.join(" ") : `${r.supporting} argumentów za, ${r.risks} ryzyk`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
