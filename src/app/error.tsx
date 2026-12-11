"use client";

import { useEffect } from "react";
import { TriangleAlert } from "lucide-react";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center text-center">
      <TriangleAlert className="mb-4 size-7 text-loss" aria-hidden />
      <h1 className="text-xl text-ink">Nie udało się wczytać widoku</h1>
      <p className="mt-2 max-w-md text-sm text-ink-3">
        Błąd po stronie serwera (np. niedostępna baza danych lub źródło). Szczegóły zapisano w logach{error.digest ? ` — kod ${error.digest}` : ""}.
      </p>
      <button type="button" onClick={reset} className="press mt-6 rounded-full bg-lime px-5 py-2 text-sm font-medium text-lime-ink">
        Spróbuj ponownie
      </button>
    </div>
  );
}
