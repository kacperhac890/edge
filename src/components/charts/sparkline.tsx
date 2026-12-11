"use client";

import { Line, LineChart, ResponsiveContainer, YAxis } from "recharts";

/** Word-sized trend; the numbers beside it carry the values. */
export function Sparkline({ data }: { data: number[] }) {
  if (data.length < 2) return <div className="flex h-full items-center justify-end text-[0.7rem] text-ink-3">za mało danych</div>;
  const rows = data.map((v, i) => ({ i, v }));
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={rows} margin={{ top: 4, right: 4, bottom: 4, left: 4 }}>
        <YAxis hide domain={["dataMin", "dataMax"]} />
        <Line type="monotone" dataKey="v" stroke="var(--lime)" strokeWidth={2} dot={false} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  );
}
