"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { LoaderCircle, LockKeyhole } from "lucide-react";

/** Admin password form; on success returns to the page the visitor came from. */
export function LoginForm({ next }: { next: string }) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [state, setState] = useState<{ kind: "idle" | "busy" } | { kind: "error"; text: string }>({ kind: "idle" });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!password) return;
    setState({ kind: "busy" });
    try {
      const r = await fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }) });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) {
        setState({ kind: "error", text: j.error ?? "Nie udało się zalogować." });
        return;
      }
      router.replace(next);
      router.refresh();
    } catch {
      setState({ kind: "error", text: "Brak połączenia z serwerem." });
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <label className="flex flex-col">
        <span className="mb-1.5 text-[0.8rem] text-ink-3">Hasło administratora</span>
        <input
          type="password"
          autoComplete="current-password"
          autoFocus
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            if (state.kind === "error") setState({ kind: "idle" });
          }}
          className="field"
          aria-invalid={state.kind === "error"}
          aria-describedby={state.kind === "error" ? "login-error" : undefined}
        />
      </label>
      {state.kind === "error" ? (
        <p id="login-error" role="alert" className="text-sm text-loss">
          {state.text}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={state.kind === "busy" || !password}
        className="press inline-flex h-11 items-center gap-2 rounded-full bg-lime px-5 text-sm font-medium text-lime-ink disabled:opacity-60"
      >
        {state.kind === "busy" ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : <LockKeyhole className="size-4" aria-hidden />}
        Zaloguj
      </button>
    </form>
  );
}
