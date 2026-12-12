"use client";

import { useEffect, useState } from "react";
import { Clock3, ExternalLink, LoaderCircle, Play, RotateCw } from "lucide-react";

/**
 * The analyse button of the static site (GitHub Pages). A static page cannot
 * start a run itself without a token in the page, so the button opens the
 * workflow on GitHub (Run workflow, owner only). Runs are public, so the page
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
  const workflow = `https://github.com/${repo}/actions/workflows/pages.yml`;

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
      <a
        href={workflow}
        target="_blank"
        rel="noopener noreferrer"
        className="press inline-flex h-10 items-center gap-2 rounded-full bg-lime px-4 text-sm font-medium text-lime-ink"
        title="Otwiera GitHub Actions: kliknij „Run workflow” (tylko właściciel repozytorium). Nowe dane pojawią się tu po ok. 10–15 min."
      >
        <Play className="size-3.5 fill-current" aria-hidden /> Analizuj <ExternalLink className="size-3 opacity-70" aria-hidden />
      </a>
    </span>
  );
}
