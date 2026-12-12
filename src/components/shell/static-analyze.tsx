"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Clock3, ExternalLink, LoaderCircle, Play, RotateCw } from "lucide-react";

/** One small workflow per day (analyse-0/1/2.yml): it starts pages.yml with that date. */
const DAYS = [
  { n: 0, word: "dziś" },
  { n: 1, word: "jutro" },
  { n: 2, word: "pojutrze" },
] as const;

/** "sobota, 13 grudnia" for today + n, in Warsaw; computed in the browser, since the page may be days old. */
function dayLabel(n: number) {
  const d = new Date(Date.now() + n * 86_400_000);
  return new Intl.DateTimeFormat("pl-PL", { timeZone: "Europe/Warsaw", weekday: "long", day: "numeric", month: "long" }).format(d);
}

/**
 * The analyse button of the static site (GitHub Pages). A static page cannot
 * start a run itself without a token in the page, so the button opens the
 * workflow for the chosen day on GitHub (Run workflow, owner only). Runs are public, so the page
 * follows them through the public API: it shows a run in progress and offers
 * a reload once the new data is published.
 */
const ACTIVE = new Set(["queued", "in_progress", "waiting", "requested", "pending"]);
const POLL_MS = 60_000;

interface Run {
  status: string;
  conclusion: string | null;
  html_url: string;
  run_started_at: string;
  updated_at: string;
}

type State = { kind: "idle" } | { kind: "running"; run: Run } | { kind: "ready" } | { kind: "failed"; run: Run };

const clock = (ms: number) => {
  const m = Math.max(0, Math.round(ms / 60_000));
  return m < 1 ? "<1 min" : `${m} min`;
};

export function StaticAnalyze({ repo, builtAt, builtLabel }: { repo: string | null; builtAt: string; builtLabel: string }) {
  const [state, setState] = useState<State>({ kind: "idle" });
  const [now, setNow] = useState(0);
  const [open, setOpen] = useState(false);
  const [labels, setLabels] = useState<string[]>([]);
  const wrap = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    if (!repo) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let sawActive = false;
    const check = async () => {
      try {
        const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/pages.yml/runs?per_page=1`, { headers: { accept: "application/vnd.github+json" }, cache: "no-store" });
        if (!r.ok) return; // rate limit or GitHub down: keep the plain button
        const run = ((await r.json()) as { workflow_runs?: Run[] }).workflow_runs?.[0];
        if (stop || !run) return;
        setNow(Date.now());
        if (ACTIVE.has(run.status)) {
          sawActive = true;
          setState({ kind: "running", run });
          timer = setTimeout(check, POLL_MS);
        } else if (run.conclusion === "success" && new Date(run.updated_at) > new Date(builtAt) && (sawActive || Date.now() - new Date(run.updated_at).getTime() < 30 * 60_000)) {
          // Published after this page was built: newer data is out.
          setState({ kind: "ready" });
        } else if (sawActive && run.conclusion && run.conclusion !== "success") {
          setState({ kind: "failed", run });
        } else setState({ kind: "idle" });
      } catch {
        /* offline: keep the plain button */
      }
    };
    void check();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [repo, builtAt]);

  const stamp = (
    <span className="hidden items-center gap-1.5 text-xs text-ink-3 xl:inline-flex" title="Kiedy zbudowano tę wersję strony">
      <Clock3 className="size-3.5" aria-hidden /> Dane z {builtLabel}
    </span>
  );
  if (!repo) return stamp;
  const workflow = (n: number) => `https://github.com/${repo}/actions/workflows/analyse-${n}.yml`;
  const hint = "Otwiera GitHub Actions: kliknij „Run workflow”, wpisz hasło i potwierdź (tylko właściciel repozytorium). Nowe dane pojawią się tu po ok. 10–15 min.";

  if (state.kind === "running")
    return (
      <span className="flex items-center gap-3">
        {stamp}
        <a
          href={state.run.html_url}
          target="_blank"
          rel="noopener noreferrer"
          className="press inline-flex h-10 items-center gap-2 rounded-full border border-pending/40 px-4 text-sm text-pending"
          title="Analiza działa w GitHub Actions; strona zaktualizuje się po publikacji (zwykle 10–15 min)"
        >
          <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> Analiza w toku · {clock(now - new Date(state.run.run_started_at).getTime())}
        </a>
      </span>
    );
  if (state.kind === "ready")
    return (
      <button type="button" onClick={() => window.location.reload()} className="press inline-flex h-10 items-center gap-2 rounded-full bg-lime px-4 text-sm font-medium text-lime-ink">
        <RotateCw className="size-3.5" aria-hidden /> Nowe dane — odśwież
      </button>
    );
  return (
    <span className="flex items-center gap-3">
      {state.kind === "failed" ? (
        <a href={state.run.html_url} target="_blank" rel="noopener noreferrer" className="hidden text-xs text-loss underline-offset-2 hover:underline sm:inline">
          Ostatnia analiza nie powiodła się
        </a>
      ) : (
        stamp
      )}
      <div ref={wrap} className="relative">
        <div className="flex h-10 items-stretch rounded-full bg-lime text-lime-ink shadow-[0_8px_24px_-12px_oklch(0.915_0.19_123/0.7)]">
          <a href={workflow(0)} target="_blank" rel="noopener noreferrer" title={hint} className="press inline-flex items-center gap-2 whitespace-nowrap rounded-l-full pl-4 pr-3 text-sm font-medium">
            <Play className="size-3.5 fill-current" aria-hidden />
            <span>
              Analizuj<span className="hidden sm:inline"> dziś</span>
            </span>
            <ExternalLink className="size-3 opacity-70" aria-hidden />
          </a>
          <span className="my-2.5 w-px bg-lime-ink/20" aria-hidden />
          <button
            type="button"
            onClick={() => {
              setLabels(DAYS.map((d) => dayLabel(d.n)));
              setOpen((o) => !o);
            }}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label="Wybierz dzień analizy"
            className="press inline-flex items-center rounded-r-full pl-2 pr-3"
          >
            <ChevronDown className={`size-4 transition-transform duration-150 ${open ? "rotate-180" : ""}`} aria-hidden />
          </button>
        </div>
        {open ? (
          <div role="menu" aria-label="Dzień analizy" className="menu-pop absolute right-0 top-full z-[var(--z-popover)] mt-2 w-64 rounded-2xl border border-line bg-surface p-1.5 shadow-[var(--shadow-pop)]">
            {DAYS.map((d, i) => (
              <a
                key={d.n}
                role="menuitem"
                href={workflow(d.n)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setOpen(false)}
                className="press flex w-full items-baseline justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm text-ink-2 hover:bg-surface-2 hover:text-ink"
              >
                <span>Analizuj {d.word}</span>
                <span className="text-[0.75rem] text-ink-3 first-letter:uppercase">{labels[i]?.replace(/^(\S+),?\s/, "") ?? ""}</span>
              </a>
            ))}
            <p className="px-3 pb-1.5 pt-2 text-[0.72rem] leading-snug text-ink-3">
              Otwiera GitHub: kliknij „Run workflow”, wpisz hasło i potwierdź. Analiza z publikacją trwa ok. 10–15 min; kursy na kolejne dni bukmacherzy publikują stopniowo.
            </p>
          </div>
        ) : null}
      </div>
    </span>
  );
}
