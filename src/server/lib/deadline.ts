import "server-only";

/**
 * A soft time budget for one pass of the analysis. Serverless functions are
 * cut off after a fixed time, so a pass that warms the caches stops starting
 * new network requests once its budget is spent; everything fetched so far
 * stays cached and the next pass carries on from there.
 */
export class DeadlineError extends Error {
  constructor() {
    super("Wyczerpano budżet czasu przebiegu");
    this.name = "DeadlineError";
  }
}

declare global {
  var __edgeDeadline: number | undefined;
  var __edgeDeadlineHit: boolean | undefined;
}

export function setDeadline(at: number | undefined) {
  globalThis.__edgeDeadline = at;
  globalThis.__edgeDeadlineHit = false;
}

/** Throws (and remembers it) once the current pass is over its budget. Call before each network request. */
export function checkDeadline() {
  const at = globalThis.__edgeDeadline;
  if (at && Date.now() > at) {
    globalThis.__edgeDeadlineHit = true;
    throw new DeadlineError();
  }
}

export function deadlineHit(): boolean {
  return Boolean(globalThis.__edgeDeadlineHit);
}
