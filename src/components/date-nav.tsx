import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { addDays, formatDateLong, warsawDate } from "@/lib/time";
import { cx } from "./ui";

/** Day switcher. `minDate` bounds the way back (a static snapshot has pages for a limited range of days). */
export function DateNav({ date, href, maxFuture = 1, minDate }: { date: string; href: (day: string) => string; maxFuture?: number; minDate?: string }) {
  const today = warsawDate();
  const next = addDays(date, 1);
  const prev = addDays(date, -1);
  const canNext = next <= addDays(today, maxFuture);
  const canPrev = !minDate || prev >= minDate;
  return (
    <div className="flex items-center gap-1 rounded-full border border-line bg-surface/60 p-1">
      <Link
        href={canPrev ? href(prev) : "#"}
        aria-disabled={!canPrev}
        className={cx("press rounded-full p-1.5", canPrev ? "text-ink-3 hover:bg-surface-2 hover:text-ink" : "pointer-events-none text-ink-3/30")}
        aria-label="Poprzedni dzień"
      >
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

