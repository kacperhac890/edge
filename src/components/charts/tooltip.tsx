export function ChartTip({ title, rows }: { title: string; rows: Array<{ k: string; v: string; swatch?: string }> }) {
  return (
    <div className="rounded-xl border border-line bg-surface-2 px-3 py-2 text-xs shadow-[var(--shadow-pop)]">
      <p className="mb-1 text-ink-3">{title}</p>
      {rows.map((r) => (
        <p key={r.k} className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-ink-2">
            {r.swatch ? <span className="size-2 rounded-full" style={{ background: r.swatch }} /> : null}
            {r.k}
          </span>
          <span className="num text-ink">{r.v}</span>
        </p>
      ))}
    </div>
  );
}
