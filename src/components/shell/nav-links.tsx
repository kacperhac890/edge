"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { BadgePercent, CalendarDays, ChartLine, Database, Ellipsis, History, LayoutGrid, ScanSearch, SlidersHorizontal, Ticket, X } from "lucide-react";
import { NAV } from "./nav";
import { cx } from "../ui";

const ICONS = { LayoutGrid, CalendarDays, ScanSearch, Ticket, BadgePercent, History, ChartLine, Database, SlidersHorizontal };

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

export function SideNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Główna nawigacja" className="flex flex-col gap-0.5">
      {NAV.map((n) => {
        const Icon = ICONS[n.icon];
        const active = isActive(pathname, n.href);
        return (
          <Link
            key={n.href}
            href={n.href}
            aria-current={active ? "page" : undefined}
            className={cx(
              "press group flex items-center gap-3 rounded-xl px-3 py-2.5 text-[0.9rem]",
              active ? "bg-surface-2 text-ink shadow-[inset_0_1px_0_oklch(1_0_0/0.05)]" : "text-ink-3 hover:bg-surface/70 hover:text-ink-2",
            )}
          >
            <Icon className={cx("size-[18px] shrink-0", active ? "text-lime" : "text-ink-3 group-hover:text-ink-2")} strokeWidth={1.8} aria-hidden />
            {n.label}
          </Link>
        );
      })}
    </nav>
  );
}

const PRIMARY = ["/", "/events", "/coupons", "/performance"];

export function BottomNav() {
  const pathname = usePathname();
  // The sheet belongs to the page it was opened on: navigating closes it without an effect.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const setOpen = (v: boolean) => setOpenOn(v ? pathname : null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const more = NAV.filter((n) => !PRIMARY.includes(n.href));
  const moreActive = more.some((n) => isActive(pathname, n.href));

  return (
    <>
      <nav
        aria-label="Nawigacja mobilna"
        className="glass fixed inset-x-3 bottom-3 z-[var(--z-nav)] flex items-stretch justify-between rounded-[22px] border border-line px-1.5 py-1.5 shadow-[var(--shadow-pop)] lg:hidden"
        style={{ paddingBottom: "max(0.375rem, env(safe-area-inset-bottom))" }}
      >
        {NAV.filter((n) => PRIMARY.includes(n.href)).map((n) => {
          const Icon = ICONS[n.icon];
          const active = isActive(pathname, n.href);
          return (
            <Link
              key={n.href}
              href={n.href}
              aria-current={active ? "page" : undefined}
              className={cx("press flex flex-1 flex-col items-center gap-1 rounded-2xl py-1.5 text-[0.68rem]", active ? "bg-surface-3 text-ink" : "text-ink-3")}
            >
              <Icon className={cx("size-5", active && "text-lime")} strokeWidth={1.8} aria-hidden />
              {n.short}
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={cx("press flex flex-1 flex-col items-center gap-1 rounded-2xl py-1.5 text-[0.68rem]", moreActive ? "bg-surface-3 text-ink" : "text-ink-3")}
          aria-haspopup="dialog"
        >
          <Ellipsis className={cx("size-5", moreActive && "text-lime")} strokeWidth={1.8} aria-hidden />
          Więcej
        </button>
      </nav>
      <dialog
        ref={dialog}
        onClose={() => setOpen(false)}
        onClick={(e) => e.target === dialog.current && setOpen(false)}
        className="sheet m-0 mt-auto w-full max-w-none bg-transparent p-3 text-ink backdrop:bg-black/50 lg:hidden"
        aria-label="Więcej sekcji"
      >
        <div className="card p-2" style={{ marginBottom: "env(safe-area-inset-bottom)" }}>
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-sm text-ink-3">Więcej</span>
            <button type="button" onClick={() => setOpen(false)} className="press rounded-full p-2 text-ink-3 hover:text-ink" aria-label="Zamknij">
              <X className="size-4" />
            </button>
          </div>
          {more.map((n) => {
            const Icon = ICONS[n.icon];
            const active = isActive(pathname, n.href);
            return (
              <Link key={n.href} href={n.href} className={cx("press flex items-center gap-3 rounded-xl px-3 py-3", active ? "bg-surface-2 text-ink" : "text-ink-2")}>
                <Icon className={cx("size-5", active ? "text-lime" : "text-ink-3")} strokeWidth={1.8} aria-hidden />
                {n.label}
              </Link>
            );
          })}
        </div>
      </dialog>
    </>
  );
}
