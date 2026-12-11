export function Logo({ className }: { className?: string }) {
  return (
    <span className={className}>
      <span className="inline-flex items-center gap-2.5">
        <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden>
          <rect x="0.5" y="0.5" width="25" height="25" rx="8" fill="oklch(0.25 0.03 155)" stroke="oklch(0.42 0.035 152 / 0.7)" />
          <path d="M7 18.5 18.5 7" stroke="var(--lime)" strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="18.5" cy="7" r="2.2" fill="var(--lime)" />
        </svg>
        <span className="text-[1.05rem] font-semibold tracking-[0.18em] text-ink">EDGE</span>
      </span>
    </span>
  );
}
