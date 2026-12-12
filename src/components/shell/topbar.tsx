import Link from "next/link";
import { Suspense } from "react";
import { CircleDot, Clock3, LockKeyhole, Play } from "lucide-react";
import { after } from "next/server";
import { maybeUpkeep } from "@/server/jobs";
import { canAct } from "@/server/lib/guard";
import { engineStatus } from "@/server/queries";
import { ANALYSIS_DAYS_AHEAD, dayWord, formatDateLong, formatDateTime, formatTime } from "@/lib/time";
import { STATIC_REFRESH, STATIC_SITE } from "@/lib/links";
import { AnalyzeButton } from "./analyze-button";
import { Logo } from "./logo";
import { cx } from "../ui";

export async function TopBar() {
  const [s, admin] = await Promise.all([engineStatus(), canAct()]);
  if (!STATIC_SITE) after(maybeUpkeep);
  const last = s.last;
  const statusTone = s.running ? "text-pending" : !last ? "text-ink-3" : last.status === "error" ? "text-loss" : last.status === "warn" ? "text-pending" : "text-win";
  const statusText = s.running
    ? "Analiza w toku"
    : !last
      ? "Brak analiz"
      : last.slateDate >= s.today
        ? `Analiza ${last.slateDate === s.today ? "" : `na ${dayWord(last.slateDate, s.today)} `}${formatTime(last.asOf)}${last.status === "error" ? " · błąd" : last.status === "warn" ? " · z ostrzeżeniami" : ""}`
        : `Ostatnia analiza ${last.slateDate}`;
  return (
    <header className="sticky top-0 z-[var(--z-sticky)] -mx-4 mb-2 px-4 pt-3 pb-3 sm:-mx-6 sm:px-6 lg:-mx-10 lg:px-10">
      <div className="glass flex items-center justify-between gap-3 rounded-[20px] border border-line px-3 py-2 sm:px-4">
        <div className="flex min-w-0 items-center gap-3">
          <Link href="/" className="lg:hidden" aria-label="EDGE — dashboard">
            <Logo />
          </Link>
          <p className="hidden truncate text-sm text-ink-2 first-letter:uppercase sm:block lg:text-[0.95rem]">{formatDateLong(s.today)}</p>
        </div>
        <div className="flex items-center gap-2 sm:gap-3">
          <Link
            href="/analysis"
            className="press hidden items-center gap-2 rounded-full border border-line px-3 py-1.5 text-xs text-ink-2 hover:border-line-strong md:inline-flex"
            title="Status silnika analizy"
          >
            <CircleDot className={cx("size-3.5", statusTone, s.running && "animate-pulse")} aria-hidden />
            {statusText}
          </Link>
          <Link
            href="/sources"
            className={cx(
              "press rounded-full px-2.5 py-1 text-[0.7rem] font-semibold tracking-[0.12em] ring-1 ring-inset",
              s.mode === "DEMO" ? "bg-pending/10 text-pending ring-pending/30" : "bg-win/10 text-win ring-win/30",
            )}
            title={s.mode === "DEMO" ? "Dane syntetyczne — brak kluczy API. Kliknij, aby zobaczyć źródła." : "Prawdziwe źródła danych"}
          >
            {s.mode}
          </Link>
          {STATIC_SITE ? (
            <span
              className="inline-flex h-10 items-center gap-2 rounded-full border border-line px-4 text-sm text-ink-2"
              title={`Strona statyczna: analiza i publikacja uruchamiają się automatycznie codziennie ${STATIC_REFRESH} (GitHub Actions)`}
            >
              <Clock3 className="size-3.5 text-lime" aria-hidden /> Stan na {formatDateTime(new Date().toISOString())}
            </span>
          ) : !admin ? (
            <Link
              href="/login"
              className="press inline-flex h-10 items-center gap-2 rounded-full border border-lime/40 px-4 text-sm font-medium text-lime hover:bg-lime/10"
              title="Analizy uruchamia administrator — zaloguj się hasłem"
            >
              <LockKeyhole className="size-3.5" aria-hidden /> Zaloguj
            </Link>
          ) : (
            <Suspense
              fallback={
                <span className="inline-flex h-10 items-center gap-2 rounded-full bg-lime px-4 text-sm font-medium text-lime-ink">
                  <Play className="size-3.5 fill-current" aria-hidden /> Analizuj
                </span>
              }
            >
              <AnalyzeButton busy={s.running} today={s.today} daysAhead={ANALYSIS_DAYS_AHEAD} />
            </Suspense>
          )}
        </div>
      </div>
    </header>
  );
}
