export type Sleep = (ms: number) => Promise<void>;

export const defaultSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Upper bound for a single backoff wait. */
export const MAX_BACKOFF_MS = 15_000;

/** Exponential backoff: `base * 2^attempt` (attempt is 0-based), capped. */
export function backoffDelay(baseMs: number, attempt: number): number {
  return Math.min(baseMs * 2 ** attempt, MAX_BACKOFF_MS);
}

/** HTTP statuses worth retrying: rate limiting and server-side failures. */
export function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}
