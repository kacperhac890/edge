"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Clock3, ExternalLink, LoaderCircle, LockKeyhole, Play, RotateCw } from "lucide-react";

/**
 * The analyse button of the static site (GitHub Pages).
 *
 * The page has no server, so the analysis runs in GitHub Actions (pages.yml).
 * Starting it needs a GitHub token; the build bakes that token into the page
 * only encrypted with the analysis password (NEXT_PUBLIC_EDGE_DISPATCH,
 * scripts/seal-dispatch.mjs: PBKDF2 + AES-GCM). The password typed here
 * decrypts it in the browser and the page starts the run through the GitHub
 * API; the workflow checks the password once more. Without a sealed token the
 * button falls back to opening the workflow on GitHub.
 *
 * Runs are public, so the page follows them through the public API: a run in
 * progress, then a reload once the new data is published.
 */
const DAYS = [
  { n: 0, word: "dziś" },
  { n: 1, word: "jutro" },
  { n: 2, word: "pojutrze" },
] as const;

const SEALED = process.env.NEXT_PUBLIC_EDGE_DISPATCH || null;
const ACTIVE = new Set(["queued", "in_progress", "waiting", "requested", "pending"]);
const POLL_MS = 30_000;

/** Today + n in Warsaw, computed in the browser: the page itself may be days old. */
const dayIso = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw" }).format(new Date(Date.now() + n * 86_400_000));
const dayLabel = (n: number) =>
  new Intl.DateTimeFormat("pl-PL", { timeZone: "Europe/Warsaw", day: "numeric", month: "long" }).format(new Date(Date.now() + n * 86_400_000));

const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Decrypts the sealed token; throws on a wrong password (the AES-GCM tag does not match). */
async function unseal(sealed: string, password: string): Promise<string> {
  const [iter, salt, iv, data] = sealed.split(".");
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey({ name: "PBKDF2", salt: b64(salt), iterations: Number(iter), hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(iv) }, key, b64(data)));
}

interface Run {
  status: string;
  conclusion: string | null;
  html_url: string;
  created_at: string;
  run_started_at: string;
  updated_at: string;
}

type State = { kind: "idle" } | { kind: "running"; run: Run | null; since: number } | { kind: "ready" } | { kind: "failed"; run: Run };

const clock = (ms: number) => {
  const m = Math.max(0, Math.round(ms / 60_000));
  return m < 1 ? "<1 min" : `${m} min`;
};

export function StaticAnalyze({ repo, builtAt, builtLabel }: { repo: string | null; builtAt: string; builtLabel: string }) {
  const [state, setState] = useState<State>({ kind: "idle" });
  const [now, setNow] = useState(0);
  /** null: closed; "menu": day list; a number: password form for that day. */
  const [panel, setPanel] = useState<null | "menu" | number>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [kick, setKick] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  const sawActive = useRef(false);
  /** When this page started a run: until GitHub lists it, older runs do not count. */
  const startedAt = useRef(0);

  useEffect(() => {
    if (panel == null) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !wrap.current?.contains(e.target as Node)) setPanel(null);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [panel]);

  useEffect(() => {
    if (!repo) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      try {
        const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/pages.yml/runs?per_page=1`, { headers: { accept: "application/vnd.github+json" }, cache: "no-store" });
        if (stop) return;
        if (!r.ok) {
          // Rate limit or GitHub down: keep what is shown, try again later while waiting for a run.
          if (startedAt.current) timer = setTimeout(check, POLL_MS);
          return;
        }
        const run = ((await r.json()) as { workflow_runs?: Run[] }).workflow_runs?.[0];
        if (stop) return;
        setNow(Date.now());
        const waiting = startedAt.current > 0 && (!run || new Date(run.created_at).getTime() < startedAt.current - 60_000);
        if (waiting) {
          // Started here a moment ago; GitHub lists the new run within seconds.
          timer = setTimeout(check, 5_000);
          return;
        }
        if (!run) return;
        if (ACTIVE.has(run.status)) {
          sawActive.current = true;
          setState({ kind: "running", run, since: new Date(run.run_started_at || run.created_at).getTime() });
          timer = setTimeout(check, POLL_MS);
        } else if (run.conclusion === "success" && sawActive.current && new Date(run.updated_at) > new Date(builtAt)) {
          // A run this page watched has published: newer data is out. (A run that ended before
          // the page was opened is what built it, so it does not count.)
          setState({ kind: "ready" });
        } else if (sawActive.current && run.conclusion && run.conclusion !== "success") {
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
  }, [repo, builtAt, kick]);

  const start = async (n: number) => {
    if (!repo || !SEALED || busy) return;
    setBusy(true);
    setError(null);
    try {
      let token: string;
      try {
        token = await unseal(SEALED, password);
      } catch {
        setError("Nieprawidłowe hasło.");
        return;
      }
      const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/pages.yml/dispatches`, {
        method: "POST",
        headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ ref: "main", inputs: { analyse: "true", days: dayIso(n), haslo: password } }),
      });
      if (!r.ok) {
        setError(r.status === 401 || r.status === 403 ? "GitHub odrzucił klucz (wygasł lub ma za małe uprawnienia)." : `GitHub nie przyjął zlecenia (${r.status}). Spróbuj ponownie za chwilę.`);
        return;
      }
      startedAt.current = Date.now();
      sawActive.current = true;
      setNow(Date.now());
      setState({ kind: "running", run: null, since: Date.now() });
      setPanel(null);
      setKick((k) => k + 1);
    } catch {
      setError("Brak połączenia z GitHubem.");
    } finally {
      setBusy(false);
    }
  };

  const stamp = (
    <span className="hidden items-center gap-1.5 text-xs text-ink-3 xl:inline-flex" title="Kiedy zbudowano tę wersję strony">
      <Clock3 className="size-3.5" aria-hidden /> Dane z {builtLabel}
    </span>
  );
  if (!repo) return stamp;
  const workflow = (n: number) => `https://github.com/${repo}/actions/workflows/analyse-${n}.yml`;

  if (state.kind === "running")
    return (
      <span className="flex items-center gap-3">
        {stamp}
        <a
          href={state.run?.html_url ?? `https://github.com/${repo}/actions`}
          target="_blank"
          rel="noopener noreferrer"
          className="press inline-flex h-10 items-center gap-2 rounded-full border border-pending/40 px-4 text-sm text-pending"
          title="Analiza działa w GitHub Actions; strona zaktualizuje się po publikacji (zwykle 10–15 min)"
        >
          <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> {state.run ? <>Analiza w toku · {clock(now - state.since)}</> : "Uruchamiam analizę…"}
        </a>
      </span>
    );
  if (state.kind === "ready")
    return (
      <button type="button" onClick={() => window.location.reload()} className="press inline-flex h-10 items-center gap-2 rounded-full bg-lime px-4 text-sm font-medium text-lime-ink">
        <RotateCw className="size-3.5" aria-hidden /> Nowe dane — odśwież
      </button>
    );

  const ask = (n: number) => {
    setError(null);
    setPanel(n);
  };
  const day = typeof panel === "number" ? DAYS[panel] : null;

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
          {SEALED ? (
            <button type="button" onClick={() => (panel === 0 ? setPanel(null) : ask(0))} className="press inline-flex items-center gap-2 whitespace-nowrap rounded-l-full pl-4 pr-3 text-sm font-medium">
              <Play className="size-3.5 fill-current" aria-hidden />
              <span>
                Analizuj<span className="hidden sm:inline"> dziś</span>
              </span>
            </button>
          ) : (
            <a href={workflow(0)} target="_blank" rel="noopener noreferrer" title="Otwiera GitHub Actions: Run workflow, hasło, potwierdź." className="press inline-flex items-center gap-2 whitespace-nowrap rounded-l-full pl-4 pr-3 text-sm font-medium">
              <Play className="size-3.5 fill-current" aria-hidden />
              <span>
                Analizuj<span className="hidden sm:inline"> dziś</span>
              </span>
              <ExternalLink className="size-3 opacity-70" aria-hidden />
            </a>
          )}
          <span className="my-2.5 w-px bg-lime-ink/20" aria-hidden />
          <button
            type="button"
            onClick={() => setPanel((p) => (p === "menu" ? null : "menu"))}
            aria-haspopup="menu"
            aria-expanded={panel === "menu"}
            aria-label="Wybierz dzień analizy"
            className="press inline-flex items-center rounded-r-full pl-2 pr-3"
          >
            <ChevronDown className={`size-4 transition-transform duration-150 ${panel === "menu" ? "rotate-180" : ""}`} aria-hidden />
          </button>
        </div>

        {panel === "menu" ? (
          <div role="menu" aria-label="Dzień analizy" className="menu-pop absolute right-0 top-full z-[var(--z-popover)] mt-2 w-60 rounded-2xl border border-line bg-surface p-1.5 shadow-[var(--shadow-pop)]">
            {DAYS.map((d) =>
              SEALED ? (
                <button
                  key={d.n}
                  type="button"
                  role="menuitem"
                  onClick={() => ask(d.n)}
                  className="press flex w-full items-baseline justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm text-ink-2 hover:bg-surface-2 hover:text-ink"
                >
                  <span>Analizuj {d.word}</span>
                  <span className="text-[0.75rem] text-ink-3">{dayLabel(d.n)}</span>
                </button>
              ) : (
                <a
                  key={d.n}
                  role="menuitem"
                  href={workflow(d.n)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setPanel(null)}
                  className="press flex w-full items-baseline justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm text-ink-2 hover:bg-surface-2 hover:text-ink"
                >
                  <span>Analizuj {d.word}</span>
                  <span className="text-[0.75rem] text-ink-3">{dayLabel(d.n)}</span>
                </a>
              ),
            )}
            <p className="px-3 pb-1.5 pt-2 text-[0.72rem] leading-snug text-ink-3">Kursy na kolejne dni bukmacherzy publikują stopniowo — im bliżej meczu, tym więcej rynków.</p>
          </div>
        ) : null}

        {day ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void start(day.n);
            }}
            className="menu-pop absolute right-0 top-full z-[var(--z-popover)] mt-2 w-72 rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-pop)]"
          >
            <p className="text-sm text-ink">
              Analiza na {day.word} <span className="text-ink-3">· {dayLabel(day.n)}</span>
            </p>
            <label className="mt-3 block">
              <span className="mb-1.5 block text-[0.75rem] text-ink-3">Hasło</span>
              <span className="relative block">
                <LockKeyhole className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
                <input
                  type="password"
                  autoFocus
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setError(null);
                  }}
                  aria-invalid={Boolean(error)}
                  className="field pl-9"
                />
              </span>
            </label>
            {error ? (
              <p role="alert" className="mt-2 text-[0.78rem] text-loss">
                {error}
              </p>
            ) : null}
            <button
              type="submit"
              disabled={busy || !password}
              className="press mt-3 inline-flex h-10 w-full items-center justify-center gap-2 rounded-full bg-lime text-sm font-medium text-lime-ink disabled:opacity-50"
            >
              {busy ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : <Play className="size-3.5 fill-current" aria-hidden />}
              {busy ? "Sprawdzam…" : "Uruchom analizę"}
            </button>
            <p className="mt-2.5 text-[0.72rem] leading-snug text-ink-3">Analiza z publikacją trwa ok. 10–15 min. Przycisk pokaże postęp, a po publikacji zaproponuje odświeżenie strony.</p>
          </form>
        ) : null}
      </div>
    </span>
  );
}
