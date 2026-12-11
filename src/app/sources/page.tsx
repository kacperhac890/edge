import { canAct } from "@/server/lib/guard";
import type { Metadata } from "next";
import { ArrowUpRight, CircleCheck, CircleDashed } from "lucide-react";
import { HealthButton } from "@/components/sources/health-button";
import { SourcesMonitor } from "@/components/sources/monitor";
import { Callout, cx, PageHeader, Pill, SectionTitle } from "@/components/ui";
import { BOOKMAKER_LABEL, BOOKMAKERS, SPORT_LABEL } from "@/lib/domain";
import { formatDateTime } from "@/lib/time";
import { sources, sourcesMonitor } from "@/server/queries";

export const metadata: Metadata = { title: "Źródła danych" };

const KIND: Record<string, string> = { calendar: "terminarz", odds: "kursy", stats: "statystyki", lineups: "składy/kontuzje", results: "wyniki" };

export default async function SourcesPage() {
  const [s, monitor, admin] = await Promise.all([sources(), sourcesMonitor(), canAct()]);
  const names = Object.fromEntries(s.integrated.map((i) => [i.id, i.name]));
  const covered = new Set(s.integrated.filter((i) => i.configured).flatMap((i) => i.bookmakers ?? []));
  const anyOddsBooks = new Set(s.integrated.flatMap((i) => i.bookmakers ?? []));
  const hasStats = s.integrated.some((i) => i.configured && i.kind.includes("stats"));
  return (
    <div className="space-y-8">
      <PageHeader title="Źródła danych" sub="Klucze API są przechowywane wyłącznie po stronie serwera (plik .env). Interfejs widzi tylko informację, czy źródło jest skonfigurowane." />

      {s.mode === "DEMO" ? (
        <Callout tone="warn" title="Aplikacja działa w trybie DEMO">
          Do trybu LIVE potrzebne jest co najmniej jedno źródło terminarza (Betclic, API-Sports lub api-tennis.com) i jedno źródło polskich kursów (Betclic, ArbiScan lub Odds-API.io). Uzupełnij klucze w pliku <code className="rounded bg-surface-3 px-1">.env</code> (wzór: <code className="rounded bg-surface-3 px-1">.env.example</code>) i uruchom serwer ponownie. Dane DEMO nigdy nie są mieszane z prawdziwymi.
        </Callout>
      ) : (
        <Callout tone="info" title="Tryb LIVE">
          Analiza korzysta wyłącznie z prawdziwych źródeł. Wydarzenia bez zweryfikowanego kursu są odrzucane z kodem „Nie można zweryfikować aktualnego kursu”.
        </Callout>
      )}
      {s.mode === "LIVE" && !hasStats ? (
        <Callout tone="warn" title="Brak źródła statystyk — kupony nie powstaną">
          Terminarz i kursy są pobierane, ale bez formy, xG, H2H, absencji i składów silnik nie ma na czym oprzeć oceny ryzyka. Każde wydarzenie zostanie odrzucone z powodem „Niewystarczające dane do rekomendacji”. Włącz Flashscore (usuń <code className="rounded bg-surface-3 px-1">FLASHSCORE_SOURCE=off</code>) albo dodaj klucz <code className="rounded bg-surface-3 px-1">APISPORTS_KEY</code> lub <code className="rounded bg-surface-3 px-1">API_TENNIS_KEY</code>.
        </Callout>
      ) : null}

      {s.mode === "LIVE" ? <SourcesMonitor m={monitor} names={names} /> : null}

      <section className="grid gap-6 lg:grid-cols-2">
        {s.integrated.map((src) => {
          const h = s.health.find((x) => x.source === src.id);
          return (
            <article key={src.id} className="card flex flex-col p-5 sm:p-6">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base text-ink">{src.name}</h2>
                  <p className="mt-1 text-[0.78rem] text-ink-3">{src.kind.length ? src.kind.map((k) => KIND[k] ?? k).join(" · ") : "interpretacja (AI)"}</p>
                </div>
                <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
                  {src.unofficial ? <Pill tone="warn">nieoficjalne</Pill> : null}
                  {src.configured ? (
                    <Pill tone="lime">
                      <CircleCheck className="size-3" /> {src.unofficial ? "włączone" : "skonfigurowane"}
                    </Pill>
                  ) : (
                    <Pill>
                      <CircleDashed className="size-3" /> {src.unofficial ? "wyłączone" : "brak klucza"}
                    </Pill>
                  )}
                </div>
              </div>
              <p className="mt-4 text-[0.85rem] leading-relaxed text-ink-2">{src.notes}</p>
              <dl className="mt-4 grid gap-3 text-[0.8rem] sm:grid-cols-2">
                <div>
                  <dt className="text-ink-3">Koszt</dt>
                  <dd className="text-ink-2">{src.pricing}</dd>
                </div>
                <div>
                  <dt className="text-ink-3">Limity</dt>
                  <dd className="text-ink-2">{src.limits}</dd>
                </div>
                {src.sports.length ? (
                  <div className="sm:col-span-2">
                    <dt className="text-ink-3">Dyscypliny</dt>
                    <dd className="text-ink-2">{src.sports.map((x) => SPORT_LABEL[x]).join(", ")}</dd>
                  </div>
                ) : null}
                {src.bookmakers?.length ? (
                  <div className="sm:col-span-2">
                    <dt className="text-ink-3">Bukmacherzy</dt>
                    <dd className="text-ink-2">{src.bookmakers.map((b) => BOOKMAKER_LABEL[b]).join(", ")}</dd>
                  </div>
                ) : null}
                {src.envVar ? (
                  <div>
                    <dt className="text-ink-3">Zmienna środowiskowa</dt>
                    <dd>
                      <code className="rounded bg-surface-3 px-1.5 py-0.5 text-[0.75rem] text-ink-2">{src.unofficial ? `${src.envVar}=off wyłącza` : src.envVar}</code>
                    </dd>
                  </div>
                ) : null}
                {h ? (
                  <div>
                    <dt className="text-ink-3">Dzisiaj</dt>
                    <dd className="num text-ink-2">
                      {h.requestsToday} zapytań{h.lastLatencyMs != null ? ` · ${h.lastLatencyMs} ms` : ""}
                      {h.lastError ? <span className="block text-loss">Ostatni błąd {h.lastErrorAt ? formatDateTime(h.lastErrorAt) : ""}: {h.lastError}</span> : null}
                    </dd>
                  </div>
                ) : null}
              </dl>
              <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-5">
                {src.id !== "anthropic" ? <HealthButton id={src.id} disabled={!src.configured} locked={!admin} /> : <span className="text-[0.78rem] text-ink-3">{src.configured ? "Używany przy publikacji kuponów" : "Bez klucza: szablon deterministyczny"}</span>}
                {src.docsUrl ? (
                  <a href={src.docsUrl} target="_blank" rel="noreferrer noopener" className="press inline-flex items-center gap-1 text-[0.8rem] text-ink-2 hover:text-ink">
                    Dokumentacja <ArrowUpRight className="size-3.5" />
                  </a>
                ) : null}
              </div>
            </article>
          );
        })}
      </section>

      <section className="card overflow-x-auto p-5 sm:p-6">
        <SectionTitle>Pokrycie polskich bukmacherów</SectionTitle>
        <table className="w-full min-w-[520px] text-[0.83rem]">
          <tbody>
            {BOOKMAKERS.map((b) => (
              <tr key={b} className="border-t border-line/60 first:border-t-0">
                <td className="py-2 text-ink-2">{BOOKMAKER_LABEL[b]}</td>
                <td className="py-2 text-right">
                  {covered.has(b) ? <Pill tone="lime">aktywne źródło</Pill> : anyOddsBooks.has(b) ? <Pill>dostępne po dodaniu klucza</Pill> : <Pill tone="warn">brak udokumentowanego feedu</Pill>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-3 text-[0.75rem] text-ink-3">Typ trafia na kupon tylko wtedy, gdy kurs jest potwierdzony u konkretnego bukmachera ze świeżym znacznikiem czasu.</p>
      </section>

      <section className="card overflow-x-auto p-5 sm:p-6">
        <SectionTitle>Rozważone i niezintegrowane</SectionTitle>
        <ul className="divide-y divide-line/60">
          {s.evaluated.map((e) => (
            <li key={e.name} className="grid gap-1 py-3 sm:grid-cols-[180px_160px_minmax(0,1fr)] sm:gap-4">
              <a href={e.url} target="_blank" rel="noreferrer noopener" className="text-sm text-ink hover:underline hover:underline-offset-4">
                {e.name}
              </a>
              <span className={cx("text-[0.8rem]", e.verdict.startsWith("Nie") ? "text-loss" : "text-ink-3")}>{e.verdict}</span>
              <span className="text-[0.82rem] leading-relaxed text-ink-3">{e.reason}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="card p-5 sm:p-6">
        <SectionTitle>Zasady jakości danych</SectionTitle>
        <ul className="grid gap-3 text-[0.83rem] leading-relaxed text-ink-2 md:grid-cols-2">
          <li>Każda odpowiedź API jest walidowana schematem; niezgodne dane są odrzucane, nie zgadywane.</li>
          <li>Ponowienia z wykładniczym opóźnieniem i obsługą Retry-After; limity zapytań pilnowane per źródło.</li>
          <li>Cache w PostgreSQL z czasem życia zależnym od typu danych; kursy cache’owane najkrócej.</li>
          <li>Kurs bez znacznika aktualizacji nie jest używany. Kurs starszy niż limit z ustawień odrzuca typ.</li>
          <li>Wydarzenia między dostawcami łączone są po kilku kryteriach naraz (godzina, obie drużyny, kraj, oznaczenia kobiet/młodzieży/rezerw); niejednoznaczne dopasowanie nie jest przypisywane. Każde połączenie zapisywane jest z pewnością i uzasadnieniem.</li>
          <li>Brak jednego źródła nie kończy analizy — kolejne źródła statystyk są odpytywane i uzupełniają luki (H2H, absencje, metryki).</li>
          <li>Brak informacji o kontuzjach jest jawnie oznaczany i obniża ocenę jakości danych.</li>
        </ul>
      </section>
    </div>
  );
}
