/**
 * Pure polling-decision logic for the Analysis result page (kept free of React/fetch so it
 * is unit-tested). The hook (`useAnalysisPolling`) just asks "how long until the next
 * poll, or should I stop?" after every attempt.
 */
import type { AnalysisStatus } from "@clipalchemy/contract";

/** Steady-state interval while an Analysis is `pending` / `processing`. */
export const POLL_INTERVAL_MS = 2_000;
/** Backoff ceiling after repeated errors. */
export const MAX_BACKOFF_MS = 30_000;
/** After this many consecutive failed polls we stop and let the user retry manually. */
export const MAX_CONSECUTIVE_ERRORS = 8;

export function isTerminalStatus(status: AnalysisStatus | null | undefined): boolean {
  return status === "complete" || status === "failed";
}

/** 401 (signed out) and 404 (gone / not yours) will not fix themselves: stop polling. */
export function isFatalPollStatus(httpStatus: number | undefined): boolean {
  return httpStatus === 401 || httpStatus === 404;
}

export interface PollState {
  /** Latest known Analysis status (null = never fetched successfully). */
  status: AnalysisStatus | null;
  /** Failed polls in a row; 0 after any success. */
  consecutiveErrors: number;
  /** HTTP status of the last failed poll, if the failure was an HTTP response. */
  lastHttpStatus?: number;
}

/**
 * Delay in ms before the next poll, or `null` to stop.
 * - terminal status → stop
 * - fatal HTTP error (401/404) or too many consecutive errors → stop
 * - errors → exponential backoff from the base interval, capped
 * - otherwise → the base interval
 */
export function nextPollDelayMs(state: PollState): number | null {
  if (isTerminalStatus(state.status)) return null;
  if (state.consecutiveErrors > 0) {
    if (isFatalPollStatus(state.lastHttpStatus)) return null;
    if (state.consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) return null;
    return Math.min(POLL_INTERVAL_MS * 2 ** state.consecutiveErrors, MAX_BACKOFF_MS);
  }
  return POLL_INTERVAL_MS;
}
