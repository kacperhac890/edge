/** Polish number formatting used across the UI (decimal comma, tabular). */
export const odds = (x: number | null | undefined) => (x == null ? "—" : x.toFixed(2).replace(".", ","));
export const pct = (p: number | null | undefined, d = 0) => (p == null || Number.isNaN(p) ? "—" : `${(p * 100).toFixed(d).replace(".", ",")}%`);
export const signedPct = (p: number | null | undefined, d = 1) =>
  p == null || Number.isNaN(p) ? "—" : `${p > 0 ? "+" : p < 0 ? "−" : ""}${Math.abs(p * 100).toFixed(d).replace(".", ",")}%`;
export const units = (x: number | null | undefined, d = 2) =>
  x == null || Number.isNaN(x) ? "—" : `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(d).replace(".", ",")} j.`;
export const num = (x: number | null | undefined, d = 0) => (x == null || Number.isNaN(x) ? "—" : x.toFixed(d).replace(".", ","));
export const plural = (n: number, one: string, few: string, many: string) => {
  if (n === 1) return one;
  const t = n % 10;
  const h = n % 100;
  return t >= 2 && t <= 4 && (h < 12 || h > 14) ? few : many;
};
