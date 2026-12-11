export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if ((process.env.EDGE_SCHEDULER ?? "internal") !== "internal") return;
  // Serverless: no long-lived process — Vercel Cron and page visits drive the work (see vercel.json, jobs.ts).
  if (process.env.VERCEL) return;
  const { startScheduler } = await import("./server/scheduler");
  startScheduler();
}
