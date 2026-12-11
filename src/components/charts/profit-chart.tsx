"use client";

import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatDateShort } from "@/lib/time";
import { units } from "@/lib/format";
import { ChartTip } from "./tooltip";

const axis = { stroke: "var(--ink-3)", fontSize: 11, tickLine: false, axisLine: false } as const;

export function ProfitChart({ data }: { data: Array<{ date: string; profit: number; day: number }> }) {
  if (data.length < 2) return <p className="py-16 text-center text-sm text-ink-3">Za mało rozliczonych dni, by narysować przebieg.</p>;
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <defs>
          <linearGradient id="profitFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--lime)" stopOpacity={0.18} />
            <stop offset="100%" stopColor="var(--lime)" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="2 4" />
        <XAxis dataKey="date" {...axis} tickFormatter={(d: string) => formatDateShort(d)} minTickGap={32} />
        <YAxis {...axis} width={44} tickFormatter={(v: number) => v.toFixed(0)} />
        <ReferenceLine y={0} stroke="var(--line-strong)" />
        <Tooltip
          cursor={{ stroke: "var(--ink-3)", strokeDasharray: "3 3" }}
          content={({ active, payload }) =>
            active && payload?.length ? (
              <ChartTip
                title={formatDateShort(String(payload[0].payload.date))}
                rows={[
                  { k: "Narastająco", v: units(payload[0].payload.profit), swatch: "var(--lime)" },
                  { k: "Wynik dnia", v: units(payload[0].payload.day) },
                ]}
              />
            ) : null
          }
        />
        <Area type="monotone" dataKey="profit" stroke="var(--lime)" strokeWidth={2} fill="url(#profitFill)" activeDot={{ r: 4, stroke: "var(--surface)", strokeWidth: 2, fill: "var(--lime)" }} isAnimationActive={false} />
      </AreaChart>
    </ResponsiveContainer>
  );
}
