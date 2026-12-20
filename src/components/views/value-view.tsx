import { SearchX } from "lucide-react";
import { Callout, cx, DemoNotice, EmptyState, Meter, PageHeader, Pill, ResultBadge, SectionTitle } from "@/components/ui";
import { BOOKMAKER_LABEL, describePick, SPORT_LABEL } from "@/lib/domain";
import { odds, pct, plural, signedPct } from "@/lib/format";
import { formatDateShort, formatTime, warsawDate } from "@/lib/time";
import { appMode } from "@/server/env";
import { TRIAL_TARGET } from "@/server/engine/value-bets";
import { valueBets, type ValueBetView } from "@/server/queries";

const VERDICT = {
  collecting: { tone: "warn", title: "Próba trwa — nie graj tego za pieniądze" },
  passed: { tone: "info", title: "Próba zaliczona" },
  failed: { tone: "bad", title: "Próba niezaliczona — nie ma dowodu, że te kursy były zawyżone" },
} as const;

export async function ValueView() {
  const { bets, trial } = await valueBets();
  const today = warsawDate();
  const open = bets.filter((b) => b.slateDate >= today && b.result === "PENDING").sort((a, b) => a.startTime.localeCompare(b.startTime));
  const past = bets.filter((b) => !open.includes(b)).slice(0, 200);
  const v = VERDICT[trial.verdict];
  return (
    <div className="space-y-8">
      <PageHeader title="Zawyżone kursy" sub="Pojedyncze zakłady, w których kurs Betclic jest wyższy od uczciwego kursu innych polskich bukmacherów (bez marży). Bez typowania zwycięzców — liczy się tylko cena." />
      {appMode() === "DEMO" ? <DemoNotice compact /> : null}

      <Callout tone={v.tone} title={v.title}>
        {trial.verdict === "collecting"
          ? `EDGE zapisuje znalezione kursy i porównuje je z uczciwym kursem tuż przed meczem. Werdykt zapadnie po ${TRIAL_TARGET} typach; do tego czasu nie wiadomo, czy ta metoda zarabia.`
          : trial.verdict === "passed"
            ? "Kursy były średnio wyższe od uczciwego kursu tuż przed meczem, także po uwzględnieniu przypadku. To przewaga w przeszłości, nie gwarancja zysku."
            : "Średnia przewaga względem kursu tuż przed meczem nie odróżnia się od zera albo jest ujemna."}
      </Callout>

      <section className="rise card p-5 sm:p-6">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-6 lg:grid-cols-4">
          <Stat k="Postęp próby" v={`${trial.closed} / ${TRIAL_TARGET}`} sub={`${trial.found} ${plural(trial.found, "znaleziony typ", "znalezione typy", "znalezionych typów")}`}>
            <Meter value={trial.closed / TRIAL_TARGET} label="Postęp próby" />
          </Stat>
          <Stat
            k="Przewaga przed meczem"
            v={trial.closing ? signedPct(trial.closing.mean) : "—"}
            sub={trial.closing ? `95%: ${signedPct(trial.closing.lo)} do ${signedPct(trial.closing.hi)}` : "za mało typów"}
            tone={trial.closing ? (trial.closing.mean >= 0 ? "text-win" : "text-loss") : undefined}
          />
          <Stat k="Trafione" v={trial.settled ? `${trial.won} z ${trial.settled}` : "—"} sub="rozliczone typy" />
          <Stat k="Zwrot przy równych stawkach" v={signedPct(trial.roi)} sub="na sucho, bez podatku" tone={trial.roi == null ? undefined : trial.roi >= 0 ? "text-win" : "text-loss"} />
        </dl>
      </section>

      <section>
        <SectionTitle aside={open.length ? `${open.length}` : undefined}>Przed rozpoczęciem</SectionTitle>
        {open.length ? (
          <Rows bets={open} />
        ) : (
          <EmptyState icon={<SearchX className="size-6" />} title="Brak zawyżonych kursów">
            Pojawiają się rzadko, w próbce z grudnia w kilku meczach na sto. EDGE szuka ich przy każdej analizie.
          </EmptyState>
        )}
      </section>

      {past.length ? (
        <section>
          <SectionTitle>Zakończone</SectionTitle>
          <Rows bets={past} />
        </section>
      ) : null}
    </div>
  );
}

function Stat({ k, v, sub, tone, children }: { k: string; v: string; sub: string; tone?: string; children?: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[0.78rem] text-ink-3">{k}</dt>
      <dd className={cx("num mt-1 text-xl text-ink", tone)}>{v}</dd>
      <dd className="mt-1 text-[0.75rem] text-ink-3">{sub}</dd>
      {children ? <dd className="mt-2">{children}</dd> : null}
    </div>
  );
}

function Rows({ bets }: { bets: ValueBetView[] }) {
  return (
    <ul className="card divide-y divide-line/60">
      {bets.map((b) => (
        <li key={b.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2 px-5 py-4">
          <div className="min-w-0">
            <p className="text-sm font-medium text-ink">{describePick(b.market, b.selection, b.line, b.home, b.away, b.sport)}</p>
            <p className="mt-0.5 text-[0.8rem] text-ink-2">
              {b.home} – {b.away}
            </p>
            <p className="mt-0.5 text-[0.75rem] text-ink-3">
              <span className="num">
                {formatDateShort(b.slateDate)}, {formatTime(b.startTime)}
              </span>{" "}
              · {SPORT_LABEL[b.sport]} · {b.competition}
            </p>
            <p className="mt-2 text-[0.78rem] text-ink-3">
              Uczciwy kurs <span className="num text-ink-2">{odds(1 / b.fairProb)}</span> ({pct(b.fairProb, 1)}, {b.books} {plural(b.books, "bukmacher", "bukmacherów", "bukmacherów")})
              {b.closingProb != null ? (
                <>
                  {" "}
                  · tuż przed meczem <span className="num text-ink-2">{odds(1 / b.closingProb)}</span>
                </>
              ) : null}
              {b.finalScore ? <> · wynik <span className="num text-ink-2">{b.finalScore}</span></> : null}
            </p>
          </div>
          <div className="flex flex-col items-end gap-1.5 text-right">
            <span className="num text-lg text-ink">{odds(b.price)}</span>
            <span className="text-[0.72rem] text-ink-3">{BOOKMAKER_LABEL[b.bookmaker]}</span>
            <Pill tone="lime">{signedPct(b.price * b.fairProb - 1)}</Pill>
            {b.result !== "PENDING" ? <ResultBadge r={b.result} short /> : null}
          </div>
        </li>
      ))}
    </ul>
  );
}
