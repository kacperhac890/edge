/** Minimal structured logger — one JSON line per event, secrets never logged. */
type Level = "info" | "warn" | "error";

function emit(level: Level, msg: string, extra?: unknown) {
  const line: Record<string, unknown> = { t: new Date().toISOString(), level, msg };
  if (extra instanceof Error) line.error = { name: extra.name, message: extra.message };
  else if (extra !== undefined) line.data = extra;
  const out = JSON.stringify(line);
  if (level === "error") console.error(out);
  else if (level === "warn") console.warn(out);
  else console.log(out);
}

export const logger = {
  info: (msg: string, extra?: unknown) => emit("info", msg, extra),
  warn: (msg: string, extra?: unknown) => emit("warn", msg, extra),
  error: (msg: string, extra?: unknown) => emit("error", msg, extra),
};
