import type { Metadata, Viewport } from "next";
import { Onest } from "next/font/google";
import Link from "next/link";
import { BottomNav, SideNav } from "@/components/shell/nav-links";
import { Logo } from "@/components/shell/logo";
import { TopBar } from "@/components/shell/topbar";
import { connection } from "next/server";
import { STATIC_SITE } from "@/lib/links";
import "./globals.css";

const onest = Onest({ variable: "--font-onest", subsets: ["latin", "latin-ext"], display: "swap" });

export const metadata: Metadata = {
  title: { default: "EDGE — analiza sportowa i kupony AKO", template: "%s · EDGE" },
  description: "Analityka zdarzeń sportowych: dane, modele statystyczne i ostrożnie budowane kupony AKO.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#0f1a14",
  colorScheme: "dark",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // With a server every view reads the latest analysis on request; a static
  // snapshot renders them all once, at build time.
  if (!STATIC_SITE) await connection();
  return (
    <html lang="pl" className={`${onest.variable} h-full`}>
      <body className="min-h-full">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[var(--z-toast)] focus:rounded-full focus:bg-lime focus:px-4 focus:py-2 focus:text-lime-ink">
          Przejdź do treści
        </a>
        <div className="mx-auto flex min-h-dvh max-w-[1560px]">
          <aside className="sticky top-0 hidden h-dvh w-[248px] shrink-0 flex-col justify-between border-r border-line/60 px-4 py-6 lg:flex">
            <div>
              <Link href="/" className="mb-8 block px-3" aria-label="EDGE — dashboard">
                <Logo />
              </Link>
              <SideNav />
            </div>
            <div className="space-y-3 px-3 text-[0.72rem] leading-relaxed text-ink-3">
              <p>
                Tylko dla osób 18+. Hazard wiąże się z ryzykiem utraty pieniędzy i może uzależniać. Pomoc: <span className="whitespace-nowrap text-ink-2">801 889 880</span>.
              </p>
              <p>EDGE szacuje prawdopodobieństwa — nie gwarantuje wyników.</p>
            </div>
          </aside>
          <div className="flex min-w-0 flex-1 flex-col px-4 sm:px-6 lg:px-10">
            <TopBar />
            <main id="main" className="flex-1 pb-28 pt-2 lg:pb-14">
              {children}
            </main>
            <footer className="hidden border-t border-line/60 py-5 text-xs text-ink-3 lg:block">
              EDGE · analiza danych sportowych. 18+. Graj odpowiedzialnie — ustaw limity, nie odgrywaj strat. Telefon zaufania: 801 889 880.
            </footer>
            <p className="mb-24 text-center text-[0.7rem] text-ink-3 lg:hidden">18+ · Hazard może uzależniać · 801 889 880</p>
          </div>
        </div>
        <BottomNav />
      </body>
    </html>
  );
}
