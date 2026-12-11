import Link from "next/link";
import { CircleAlert, FlaskConical } from "lucide-react";
import { CONFIDENCE_LABEL, type Confidence, type Result } from "@/lib/domain";

export function cx(...xs: Array<string | false | null | undefined>) {
  return xs.filter(Boolean).join(" ");
}

export function PageHeader({ title, sub, actions }: { title: string; sub?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <header className="rise flex flex-wrap items-end justify-between gap-4 pb-6">
      <div className="min-w-0">
        <h1 className="text-[1.65rem] font-normal leading-tight tracking-[-0.02em] text-ink sm:text-3xl">{title}</h1>
        {sub ? <div className="mt-1.5 text-sm text-ink-3">{sub}</div> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export function SectionTitle({ children, aside, id }: { children: React.ReactNode; aside?: React.ReactNode; id?: string }) {
  return (
    <div className="mb-3 flex items-baseline justify-between gap-3">
      <h2 id={id} className="text-[0.95rem] font-medium text-ink">
        {children}
      </h2>
      {aside ? <div className="text-sm text-ink-3">{aside}</div> : null}
    </div>
  );
}

const confStyle: Record<Confidence, string> = {
  HIGH: "bg-lime text-lime-ink",
  MODERATE: "bg-moderate/15 text-moderate ring-1 ring-inset ring-moderate/30",
  LOW: "bg-surface-3 text-ink-2",
  REJECTED: "bg-loss/10 text-loss ring-1 ring-inset ring-loss/25",
};

export function ConfidenceBadge({ c, size = "sm" }: { c: Confidence; size?: "sm" | "xs" }) {
  return (
    <span
      className={cx(
        "inline-flex items-center rounded-full font-medium tracking-wide whitespace-nowrap",
        size === "sm" ? "px-2.5 py-0.5 text-[0.72rem]" : "px-2 py-px text-[0.66rem]",
        confStyle[c],
      )}
      title={c === "REJECTED" ? "Odrzucone przez silnik" : `Ocena jakości: ${CONFIDENCE_LABEL[c]}`}
    >
      {c === "REJECTED" ? "ODRZUCONE" : c}
    </span>
  );
}

const resStyle: Record<Result, string> = {
  WIN: "bg-win/15 text-win ring-win/30",
  LOSS: "bg-loss/12 text-loss ring-loss/30",
  VOID: "bg-surface-3 text-void ring-line",
  PENDING: "bg-pending/10 text-pending ring-pending/25",
};
const resLabel: Record<Result, string> = { WIN: "Wygrany", LOSS: "Przegrany", VOID: "Zwrot", PENDING: "W grze" };

export function ResultBadge({ r, short }: { r: Result; short?: boolean }) {
  return (
    <span className={cx("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[0.72rem] font-medium ring-1 ring-inset whitespace-nowrap", resStyle[r])}>
      <span className={cx("size-1.5 rounded-full", r === "WIN" ? "bg-win" : r === "LOSS" ? "bg-loss" : r === "VOID" ? "bg-void" : "bg-pending")} />
      {short ? r : resLabel[r]}
    </span>
  );
}

export function Pill({ children, tone = "default", className }: { children: React.ReactNode; tone?: "default" | "lime" | "warn" | "bad" | "info"; className?: string }) {
  const tones = {
    default: "bg-surface-2 text-ink-2 ring-line",
    lime: "bg-lime-dim text-lime ring-lime/25",
    warn: "bg-pending/10 text-pending ring-pending/25",
    bad: "bg-loss/10 text-loss ring-loss/25",
    info: "bg-info/10 text-info ring-info/25",
  };
  return <span className={cx("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[0.72rem] font-medium ring-1 ring-inset whitespace-nowrap", tones[tone], className)}>{children}</span>;
}

export function EmptyState({ icon, title, children, action }: { icon?: React.ReactNode; title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-[var(--radius-lg)] border border-dashed border-line-strong px-6 py-12 text-center">
      {icon ? <div className="mb-3 text-ink-3">{icon}</div> : null}
      <p className="text-base text-ink">{title}</p>
      {children ? <div className="mt-1.5 max-w-md text-sm text-ink-3">{children}</div> : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function DemoNotice({ compact }: { compact?: boolean }) {
  return (
    <div className={cx("flex items-start gap-3 rounded-[var(--radius)] border border-pending/25 bg-pending/[0.07] text-sm text-ink-2", compact ? "px-3 py-2" : "px-4 py-3")}>
      <FlaskConical className="mt-0.5 size-4 shrink-0 text-pending" aria-hidden />
      <p>
        <span className="font-medium text-pending">Tryb DEMO.</span> Ligi, drużyny, kursy i wyniki są syntetyczne i służą wyłącznie do prezentacji działania silnika. To nie są rekomendacje bukmacherskie.{" "}
        {!compact ? (
          <Link href="/sources" className="text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink">
            Jak podłączyć prawdziwe źródła
          </Link>
        ) : null}
      </p>
    </div>
  );
}

export function Callout({ tone = "info", title, children }: { tone?: "info" | "warn" | "bad"; title?: string; children: React.ReactNode }) {
  const t = { info: "border-info/25 bg-info/[0.06] text-info", warn: "border-pending/25 bg-pending/[0.07] text-pending", bad: "border-loss/25 bg-loss/[0.07] text-loss" }[tone];
  return (
    <div className={cx("flex items-start gap-3 rounded-[var(--radius)] border px-4 py-3 text-sm", t)}>
      <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="text-ink-2">
        {title ? <p className={cx("font-medium", t.split(" ").pop())}>{title}</p> : null}
        <div>{children}</div>
      </div>
    </div>
  );
}

export function KeyValue({ k, v, hint }: { k: string; v: React.ReactNode; hint?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[0.75rem] text-ink-3" title={hint}>
        {k}
      </dt>
      <dd className="num mt-0.5 truncate text-[0.95rem] text-ink">{v}</dd>
    </div>
  );
}

export function Meter({ value, tone = "lime", label }: { value: number; tone?: "lime" | "ink" | "warn"; label?: string }) {
  const v = Math.max(0, Math.min(1, value));
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-3" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)} aria-label={label}>
      <div className={cx("h-full rounded-full", tone === "lime" ? "bg-lime" : tone === "warn" ? "bg-pending" : "bg-ink-2")} style={{ width: `${v * 100}%` }} />
    </div>
  );
}
