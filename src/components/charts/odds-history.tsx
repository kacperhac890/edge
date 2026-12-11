"use client";

import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { odds } from "@/lib/format";
import { formatDateTime } from "@/lib/time";
import { ChartTip } from "./tooltip";

const axis = { stroke: "var(--ink-3)", fontSize: 11, tickLine: false, axisLine: false } as const;

/** Price of the chosen selection at the chosen bookmaker over time, against the market's range. */
export function OddsHistory({ points, bookmakerLabel }: { points: Array<{ t: string; price: number | null; range: [number, number] }>; bookmakerLabel: string }) {
  if (points.length < 2) return <p className="py-10 text-center text-sm text-ink-3">Kurs pobrano dotąd jeden raz — historia pojawi się po kolejnej analizie.</p>;
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="2 4" />
        <XAxis dataKey="t" {...axis} tickFormatter={(t: string) => formatDateTime(t).split(",").pop()?.trim() ?? t} minTickGap={24} />
        <YAxis {...axis} width={40} domain={["dataMin - 0.02", "dataMax + 0.02"]} tickFormatter={(v: number) => odds(v)} />
        <Tooltip
          cursor={{ stroke: "var(--ink-3)", strokeDasharray: "3 3" }}
          content={({ active, payload }) =>
            active && payload?.length ? (
              <ChartTip
                title={formatDateTime(String(payload[0].payload.t))}
                rows={[
                  { k: bookmakerLabel, v: odds(payload[0].payload.price), swatch: "var(--lime)" },
                  { k: "Zakres rynku", v: `${odds(payload[0].payload.range[0])}–${odds(payload[0].payload.range[1])}` },
                ]}
              />
            ) : null
          }
        />
        <Area dataKey="range" stroke="none" fill="var(--ink-2)" fillOpacity={0.12} isAnimationActive={false} />
        <Line dataKey="price" stroke="var(--lime)" strokeWidth={2} dot={{ r: 3, fill: "var(--lime)", stroke: "var(--surface)", strokeWidth: 2 }} connectNulls isAnimationActive={false} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}
