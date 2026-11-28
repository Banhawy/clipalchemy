/**
 * Analysis Status state machine. Pure: no I/O, no Prisma runtime import.
 *
 *   pending --start--> processing --succeed--> complete
 *   pending | processing --fail--> failed
 *
 * `complete` and `failed` are terminal.
 */

export const ANALYSIS_STATUSES = ["pending", "processing", "complete", "failed"] as const;
/** Values exactly equal the Prisma `AnalysisStatus` enum (asserted in status.test.ts). */
export type AnalysisStatus = (typeof ANALYSIS_STATUSES)[number];

export const ANALYSIS_EVENTS = ["start", "succeed", "fail"] as const;
export type AnalysisEvent = (typeof ANALYSIS_EVENTS)[number];

export class IllegalTransitionError extends Error {
  readonly from: AnalysisStatus;
  readonly event: AnalysisEvent;

  constructor(from: AnalysisStatus, event: AnalysisEvent) {
    super(`Illegal Analysis status transition: cannot apply "${event}" from "${from}"`);
    this.name = "IllegalTransitionError";
    this.from = from;
    this.event = event;
  }
}

const TRANSITIONS: Record<AnalysisStatus, Partial<Record<AnalysisEvent, AnalysisStatus>>> = {
  pending: { start: "processing", fail: "failed" },
  processing: { succeed: "complete", fail: "failed" },
  complete: {},
  failed: {},
};

export function transition(status: AnalysisStatus, event: AnalysisEvent): AnalysisStatus {
  const next = TRANSITIONS[status][event];
  if (next === undefined) throw new IllegalTransitionError(status, event);
  return next;
}

export function isTerminal(status: AnalysisStatus): boolean {
  return status === "complete" || status === "failed";
}
