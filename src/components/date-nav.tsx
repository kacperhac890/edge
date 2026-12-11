import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { addDays, formatDateLong, warsawDate } from "@/lib/time";
import { cx } from "./ui";

export function DateNav({ date, base, maxFuture = 1 }: { date: string; base: string; maxFuture?: number }) {
  const today = warsawDate();
  const next = addDays(date, 1);
  const canNext = next <= addDays(today, maxFuture);
  const href = (d: string) => (d === today ? base : `${base}?date=${d}`);
  return (
    <div className="flex items-center gap-1 rounded-full border border-line bg-surface/60 p-1">
      <Link href={href(addDays(date, -1))} className="press rounded-full p-1.5 text-ink-3 hover:bg-surface-2 hover:text-ink" aria-label="Poprzedni dzień">
        <ChevronLeft className="size-4" />
      </Link>
      <span className="min-w-[9.5rem] px-1 text-center text-[0.82rem] text-ink-2 first-letter:uppercase">{date === today ? "Dzisiaj" : formatDateLong(date)}</span>
      <Link
        href={canNext ? href(next) : "#"}
        aria-disabled={!canNext}
        className={cx("press rounded-full p-1.5", canNext ? "text-ink-3 hover:bg-surface-2 hover:text-ink" : "pointer-events-none text-ink-3/30")}
        aria-label="Następny dzień"
      >
        <ChevronRight className="size-4" />
      </Link>
    </div>
  );
}

export function parseDate(v: string | string[] | undefined) {
  const s = Array.isArray(v) ? v[0] : v;
  return s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : warsawDate();
}
