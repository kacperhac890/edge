"use client";

import { CartesianGrid, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from "recharts";
import { pct } from "@/lib/format";
import { ChartTip } from "./tooltip";

const axis = { stroke: "var(--ink-3)", fontSize: 11, tickLine: false, axisLine: false } as const;

/** Predicted vs observed hit rate per probability bin; the diagonal is perfect calibration. */
export function CalibrationChart({ bins }: { bins: Array<{ label: string; predicted: number; observed: number; n: number }> }) {
  if (!bins.length) return <p className="py-16 text-center text-sm text-ink-3">Brak rozliczonych typów.</p>;
  const lo = Math.max(0, Math.floor(Math.min(...bins.flatMap((b) => [b.predicted, b.observed])) * 10) / 10 - 0.05);
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ScatterChart margin={{ top: 8, right: 12, bottom: 8, left: 0 }}>
        <CartesianGrid stroke="var(--line)" strokeDasharray="2 4" />
        <XAxis type="number" dataKey="predicted" name="Przewidywane" domain={[lo, 1]} {...axis} tickFormatter={(v: number) => pct(v)} label={{ value: "przewidywane", position: "insideBottomRight", offset: -4, fill: "var(--ink-3)", fontSize: 11 }} />
        <YAxis type="number" dataKey="observed" name="Zaobserwowane" domain={[lo, 1]} {...axis} width={44} tickFormatter={(v: number) => pct(v)} />
        <ZAxis type="number" dataKey="n" range={[80, 380]} />
        <ReferenceLine segment={[{ x: lo, y: lo }, { x: 1, y: 1 }]} stroke="var(--ink-3)" strokeDasharray="4 4" />
        <Tooltip
          cursor={false}
          content={({ active, payload }) =>
            active && payload?.length ? (
              <ChartTip
                title={`Przedział ${payload[0].payload.label}`}
                rows={[
                  { k: "Przewidywane", v: pct(payload[0].payload.predicted, 1) },
                  { k: "Zaobserwowane", v: pct(payload[0].payload.observed, 1), swatch: "var(--lime)" },
                  { k: "Liczba typów", v: String(payload[0].payload.n) },
                ]}
              />
            ) : null
          }
        />
        <Scatter data={bins} fill="var(--lime)" fillOpacity={0.85} stroke="var(--surface)" strokeWidth={2} isAnimationActive={false} />
      </ScatterChart>
    </ResponsiveContainer>
  );
}
