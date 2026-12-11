import { Baseball, Basketball, HockeyStick, RugbyBall, Shuttlecock, TableTennis, TennisBall, Volleyball } from "lucide-react";
import type { Sport } from "@/lib/domain";

/** One stroke family for all disciplines; three glyphs drawn to match lucide's 2px grid. */
function Glyph({ children, size }: { children: React.ReactNode; size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  );
}

export function SportIcon({ sport, size = 16, className }: { sport: Sport; size?: number; className?: string }) {
  const p = { size, className, "aria-hidden": true, strokeWidth: 1.8 } as const;
  switch (sport) {
    case "football":
      return (
        <span className={className}>
          <Glyph size={size}>
            <circle cx="12" cy="12" r="9" />
            <path d="m12 8 3.2 2.3-1.2 3.7h-4l-1.2-3.7z" />
            <path d="M12 8V3.5M15.2 10.3l4.2-1.4M14 14l2.6 3.6M10 14l-2.6 3.6M8.8 10.3 4.6 8.9" />
          </Glyph>
        </span>
      );
    case "basketball":
      return <Basketball {...p} />;
    case "tennis":
      return <TennisBall {...p} />;
    case "volleyball":
      return <Volleyball {...p} />;
    case "hockey":
      return <HockeyStick {...p} />;
    case "handball":
      return (
        <span className={className}>
          <Glyph size={size}>
            <circle cx="12" cy="12" r="9" />
            <path d="M5.6 6.2c3.2 1.6 5 4.4 5.4 8.3M18.4 6.2c-2.4 1.9-3.6 4.7-3.4 8.4M4 15.2c5.3-1.2 10.7-1.2 16 0" />
          </Glyph>
        </span>
      );
    case "baseball":
      return <Baseball {...p} />;
    case "rugby":
      return <RugbyBall {...p} />;
    case "cricket":
      return (
        <span className={className}>
          <Glyph size={size}>
            <path d="m4 20 3-3M7 17l9.5-9.5a1.6 1.6 0 0 0 0-2.3l-.7-.7a1.6 1.6 0 0 0-2.3 0L4 14l3 3z" />
            <circle cx="18" cy="17" r="2.5" />
          </Glyph>
        </span>
      );
    case "table_tennis":
      return <TableTennis {...p} />;
    case "badminton":
      return <Shuttlecock {...p} />;
  }
}
