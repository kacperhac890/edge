import type { RunStep } from "@/server/db/schema";
import { cx } from "../ui";

const tone: Record<RunStep["status"], string> = {
  ok: "bg-win",
  warn: "bg-pending",
  error: "bg-loss",
  skipped: "bg-ink-3/50",
};

export function PipelineSteps({ steps, dense }: { steps: RunStep[]; dense?: boolean }) {
  return (
    <ol className="relative">
      {steps.map((s, i) => (
        <li key={`${s.key}-${i}`} className={cx("relative flex gap-3", dense ? "pb-3" : "pb-4", "last:pb-0")}>
          {i < steps.length - 1 ? <span className="absolute left-[4px] top-3 h-full w-px bg-line" aria-hidden /> : null}
          <span className={cx("relative mt-1.5 size-[9px] shrink-0 rounded-full ring-4 ring-surface", tone[s.status])} aria-hidden />
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-[0.85rem] text-ink">{s.label}</p>
              <span className="num shrink-0 text-[0.7rem] text-ink-3">{s.status === "skipped" ? "pominięto" : `${s.ms} ms`}</span>
            </div>
            <p className={cx("text-[0.78rem] leading-relaxed", s.status === "error" ? "text-loss" : "text-ink-3", dense && "line-clamp-2")}>{s.detail}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}
