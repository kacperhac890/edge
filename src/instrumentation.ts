export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if ((process.env.EDGE_SCHEDULER ?? "internal") !== "internal") return;
  const { startScheduler } = await import("./server/scheduler");
  startScheduler();
}
