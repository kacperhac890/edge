"use client";

import { useState } from "react";
import { LoaderCircle, PlugZap } from "lucide-react";
import { cx } from "../ui";
import { STATIC_SITE } from "@/lib/links";

export function HealthButton({ id, disabled, locked }: { id: string; disabled?: boolean; locked?: boolean }) {
  const [s, setS] = useState<{ state: "idle" | "busy" | "done"; ok?: boolean; detail?: string }>({ state: "idle" });
  // A static snapshot has no server to test from.
  if (STATIC_SITE) return null;
  async function test() {
    setS({ state: "busy" });
    try {
      const r = await fetch(`/api/sources/health?id=${encodeURIComponent(id)}`, { cache: "no-store" });
      const j = await r.json();
      setS({ state: "done", ok: Boolean(j.ok), detail: String(j.detail ?? "") });
    } catch {
      setS({ state: "done", ok: false, detail: "Brak połączenia z serwerem" });
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button
        type="button"
        onClick={test}
        disabled={disabled || locked || s.state === "busy"}
        className="press inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-[0.8rem] text-ink-2 hover:border-line-strong disabled:cursor-not-allowed disabled:opacity-40"
        title={locked ? "Test połączenia wymaga zalogowania" : disabled ? "Najpierw ustaw klucz API w pliku .env" : "Sprawdź połączenie ze źródłem"}
      >
        {s.state === "busy" ? <LoaderCircle className="size-3.5 animate-spin" /> : <PlugZap className="size-3.5" />}
        Testuj połączenie
      </button>
      {s.state === "done" ? (
        <span role="status" className={cx("text-[0.78rem]", s.ok ? "text-win" : "text-loss")}>
          {s.ok ? "Połączenie OK" : "Błąd"}
          {s.detail ? ` — ${s.detail}` : ""}
        </span>
      ) : null}
    </div>
  );
}
