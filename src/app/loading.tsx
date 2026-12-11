export default function Loading() {
  return (
    <div className="space-y-8" aria-busy="true" aria-label="Wczytywanie">
      <div className="space-y-3">
        <div className="skeleton h-4 w-32" />
        <div className="skeleton h-9 w-2/3 max-w-xl" />
      </div>
      <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
        <div className="skeleton h-80 rounded-[var(--radius-lg)]" />
        <div className="skeleton h-80 rounded-[var(--radius-lg)]" />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="skeleton h-96 rounded-[var(--radius-lg)]" />
        <div className="skeleton h-96 rounded-[var(--radius-lg)]" />
      </div>
    </div>
  );
}
