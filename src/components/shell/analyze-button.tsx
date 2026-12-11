"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Check, ChevronDown, LoaderCircle, Play, TriangleAlert } from "lucide-react";
import { addDays, dayWord, formatDateLong } from "@/lib/time";
import { cx } from "../ui";

type State =
  | { kind: "idle" }
  /** clicked: started from this button (wait for its job id); otherwise found running on load. */
  | { kind: "running"; date: string | null; jobId: number | null; step: string | null; since: number; clicked: boolean }
  | { kind: "done"; text: string }
  | { kind: "error"; text: string };

interface JobBody {
  job: null | { id: number; date: string; day: string; finishedAt?: string; error?: string; result?: { counts?: { high?: number; couponsNew?: number } } };
  running: boolean;
  progress: null | { slateDate: string; step: string; startedAt: string };
}

const POLL_MS = 2000;
const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Pages that show one day and take `?date=`: the button analyses the day on screen. */
const DATED = ["/events", "/coupons"];

/**
 * Runs the analysis for today, or for a day ahead. The main button follows the
 * day on screen (/events?date=… → that day); the menu picks any allowed day.
 */
export function AnalyzeButton({ busy, today, daysAhead }: { busy?: boolean; today: string; daysAhead: number }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const days = Array.from({ length: daysAhead + 1 }, (_, i) => addDays(today, i));
  const onScreen = params.get("date");
  const target = onScreen && DATED.includes(pathname) && days.includes(onScreen) ? onScreen : today;

  const [state, setState] = useState<State>(busy ? { kind: "running", date: null, jobId: null, step: null, since: 0, clicked: false } : { kind: "idle" });
  const [now, setNow] = useState(0);
  const [open, setOpen] = useState(false);
  const [, startTransition] = useTransition();
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (state.kind !== "done" && state.kind !== "error") return;
    const t = setTimeout(() => setState({ kind: "idle" }), 8000);
    return () => clearTimeout(t);
  }, [state]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  const finish = (job: NonNullable<JobBody["job"]>) => {
    if (job.error) {
      setState({ kind: "error", text: job.error });
      return;
    }
    const c = job.result?.counts ?? {};
    const word = dayWord(job.date, today);
    setState({
      kind: "done",
      text: `${word[0].toUpperCase()}${word.slice(1)}: ${c.couponsNew ? `nowe kupony ${c.couponsNew}` : `zakwalifikowane ${c.high ?? 0} · brak nowego kuponu`}`,
    });
    // Show the analysed day: stay on a dated page, otherwise open that day's events.
    const date = job.date;
    const showing = DATED.includes(pathname) ? (onScreen ?? today) : date === today ? date : null;
    if (showing === date) startTransition(() => router.refresh());
    else router.push(`${DATED.includes(pathname) ? pathname : "/events"}${date === today ? "" : `?date=${date}`}`);
  };

  // While a run is on, follow it on the server: step, elapsed time, outcome.
  const running = state.kind === "running";
  const jobId = running ? state.jobId : null;
  const clicked = running && state.clicked;
  useEffect(() => {
    if (!running) return;
    let stop = false;
    const tick = async () => {
      try {
        const body = (await fetch("/api/analyze", { cache: "no-store" }).then((r) => r.json())) as JobBody;
        if (stop) return;
        const job = body.job;
        // A click waits for its own job id: the last finished job is an older run.
        if (clicked && jobId == null) return;
        if (jobId == null && job && !job.finishedAt) {
          setState((s) => (s.kind === "running" ? { ...s, jobId: job.id } : s));
          return;
        }
        const mine = job != null && jobId != null && job.id === jobId;
        if (mine && job.finishedAt) return finish(job);
        if (!body.running && !mine) {
          // Started elsewhere (scheduler, CLI) and now over: just show the new data.
          setState({ kind: "idle" });
          startTransition(() => router.refresh());
          return;
        }
        setState((s) =>
          s.kind === "running"
            ? {
                ...s,
                step: body.progress?.step ?? s.step,
                date: s.date ?? body.progress?.slateDate ?? null,
                since: body.progress ? new Date(body.progress.startedAt).getTime() : s.since,
              }
            : s,
        );
      } catch {
        /* transient: try again on the next tick */
      }
    };
    const t = setInterval(tick, POLL_MS);
    const second = setInterval(() => setNow(Date.now()), 1000);
    void tick();
    return () => {
      stop = true;
      clearInterval(t);
      clearInterval(second);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, jobId, clicked]);

  async function run(date: string) {
    setOpen(false);
    setState({ kind: "running", date, jobId: null, step: null, since: Date.now(), clicked: true });
    try {
      const res = await fetch("/api/analyze", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ date }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setState({ kind: "error", text: body.error ?? "Analiza nie powiodła się" });
        return;
      }
      setState((s) => (s.kind === "running" ? { ...s, jobId: body.job?.id ?? null } : s));
    } catch {
      setState({ kind: "error", text: "Brak połączenia z serwerem" });
    }
  }

  const word = dayWord((running && state.date) || target, today);
  const elapsed = running && state.since && now ? clock(now - state.since) : "0:00";
  return (
    <div ref={wrap} className="relative flex items-center gap-2">
      <span aria-live="polite" className={cx("hidden text-xs xl:inline", state.kind === "error" ? "text-loss" : "text-ink-3")}>
        {state.kind === "done" || state.kind === "error" ? state.text : running ? `${word[0].toUpperCase()}${word.slice(1)} · ${state.step ?? "Start"} · ${elapsed}` : ""}
      </span>
      <div className="flex h-10 items-stretch rounded-full bg-lime text-lime-ink shadow-[0_8px_24px_-12px_oklch(0.915_0.19_123/0.7)]">
        <button
          type="button"
          onClick={() => run(target)}
          disabled={running}
          className="press inline-flex items-center gap-2 whitespace-nowrap rounded-l-full pl-4 pr-3 text-sm font-medium disabled:cursor-progress disabled:opacity-80 sm:pl-4.5"
          title={`Pobierz terminarz i kursy, przeanalizuj wydarzenia (${formatDateLong(target)}) i zbuduj kupony`}
        >
          {running ? (
            <LoaderCircle className="size-4 animate-spin" aria-hidden />
          ) : state.kind === "done" ? (
            <Check className="size-4" aria-hidden />
          ) : state.kind === "error" ? (
            <TriangleAlert className="size-4" aria-hidden />
          ) : (
            <Play className="size-3.5 fill-current" aria-hidden />
          )}
          {running ? (
            <span className="tabular-nums">
              Analizuję<span className="hidden sm:inline"> · {elapsed}</span>
            </span>
          ) : (
            <span>
              Analizuj<span className="hidden sm:inline"> {word}</span>
            </span>
          )}
        </button>
        <span className="my-2.5 w-px bg-lime-ink/20" aria-hidden />
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          disabled={running}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="Wybierz dzień analizy"
          className="press inline-flex items-center rounded-r-full pl-2 pr-3 disabled:cursor-progress disabled:opacity-80"
        >
          <ChevronDown className={cx("size-4 transition-transform duration-150", open && "rotate-180")} aria-hidden />
        </button>
      </div>

      {open ? (
        <div role="menu" aria-label="Dzień analizy" className="menu-pop absolute right-0 top-full z-[var(--z-popover)] mt-2 w-60 rounded-2xl border border-line bg-surface p-1.5 shadow-[var(--shadow-pop)]">
          {days.map((d) => (
            <button
              key={d}
              type="button"
              role="menuitem"
              onClick={() => run(d)}
              className={cx("press flex w-full items-baseline justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm hover:bg-surface-2", d === target ? "text-ink" : "text-ink-2")}
            >
              <span>Analizuj {dayWord(d, today)}</span>
              <span className="text-[0.75rem] text-ink-3 first-letter:uppercase">{formatDateLong(d).replace(/^(\S+),?\s/, "")}</span>
            </button>
          ))}
          <p className="px-3 pb-1.5 pt-2 text-[0.72rem] leading-snug text-ink-3">Kursy na kolejne dni bukmacherzy publikują stopniowo — im bliżej meczu, tym więcej rynków.</p>
        </div>
      ) : null}

      {(state.kind === "done" || state.kind === "error") && (
        <span role="status" className={cx("absolute right-0 top-full mt-2 w-max max-w-[16rem] rounded-xl border px-3 py-2 text-xs shadow-[var(--shadow-pop)] xl:hidden", state.kind === "error" ? "border-loss/30 bg-surface text-loss" : "border-line bg-surface text-ink-2")}>
          {state.text}
        </span>
      )}
    </div>
  );
}
