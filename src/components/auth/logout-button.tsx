"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { LogOut } from "lucide-react";

export function LogoutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
        router.refresh();
        setBusy(false);
      }}
      className="press inline-flex items-center gap-2 rounded-full border border-line px-3.5 py-2 text-sm text-ink-2 hover:border-line-strong disabled:opacity-60"
    >
      <LogOut className="size-4" aria-hidden />
      Wyloguj
    </button>
  );
}
