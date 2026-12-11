import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center text-center">
      <p className="num text-5xl font-extralight text-ink-3">404</p>
      <h1 className="mt-3 text-xl text-ink">Nie znaleziono</h1>
      <p className="mt-2 text-sm text-ink-3">Wydarzenie lub strona nie istnieje — mogło zostać usunięte z terminarza źródła.</p>
      <Link href="/" className="press mt-6 rounded-full border border-line px-5 py-2 text-sm text-ink-2 hover:border-line-strong">
        Wróć do dashboardu
      </Link>
    </div>
  );
}
