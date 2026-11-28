import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { JobFailureCode } from "@clipalchemy/contract";
import { MAX_DOWNLOAD_BYTES, type Platform } from "../lib";
import { MediaError } from "./errors";
import type { AcquiredFile, SourceName, VideoSource } from "./source";

export interface AcquiredVideo extends AcquiredFile {
  /** The source that produced the file. */
  source: SourceName;
  /** Removes the attempt's work dir. Idempotent; never throws. */
  cleanup(): Promise<void>;
}

export interface ChainDeps {
  /** Where per-attempt work dirs are created. Default os.tmpdir(). */
  tmpDir?: string;
  /** Size cap handed to every source. Default 40MB. */
  maxBytes?: number;
  /** Total time for all attempts together. Default 120s: two full default attempts, leaving room for compression + Gemini. */
  budgetMs?: number;
  /** Longest a single attempt may take. Default 60s. */
  attemptTimeoutMs?: number;
  /** Don't start another attempt with less than this left; also reserved per remaining source. Default 10s. */
  minAttemptMs?: number;
  /**
   * Extra time past an attempt's `timeoutMs` before the chain abandons a source that ignores its
   * limit (a hard backstop; well-behaved sources enforce `timeoutMs` themselves). Default 2s.
   */
  graceMs?: number;
  /** Clock in ms (injectable for tests). */
  now?: () => number;
  /** Called for every failed attempt (safe fields only: the error is a MediaError). */
  onAttemptFailed?: (source: SourceName, error: MediaError) => void;
}

const DEFAULT_BUDGET_MS = 120_000;
const DEFAULT_ATTEMPT_TIMEOUT_MS = 60_000;
const DEFAULT_MIN_ATTEMPT_MS = 10_000;
const MIN_TIMEOUT_MS = 1_000;
const DEFAULT_GRACE_MS = 2_000;

/** Failures that retrying elsewhere cannot fix: the video itself is the problem. */
const TERMINAL_CODES: ReadonlySet<JobFailureCode> = new Set([
  "unsupported_platform",
  "video_unavailable",
  "video_too_large",
]);

/** Pure. A source can override the default per error via `MediaError.terminal`. */
export function isTerminalFailure(error: MediaError): boolean {
  return error.terminal ?? TERMINAL_CODES.has(error.code);
}

/** Higher = tells the user more. */
const INFORMATIVENESS: Partial<Record<JobFailureCode, number>> = {
  platform_blocked: 4,
  timeout: 3,
  scrape_failed: 2,
  download_failed: 2,
  unsupported_platform: 1,
};

/** Pure. Ties go to the earlier source (the one the operator trusts most). */
export function pickMostInformative(errors: readonly MediaError[]): MediaError {
  let best = errors[0]!;
  for (const error of errors.slice(1)) {
    if ((INFORMATIVENESS[error.code] ?? 0) > (INFORMATIVENESS[best.code] ?? 0)) best = error;
  }
  return best;
}

/** Pure. The configured order, keeping only sources that are actually available (e.g. have an API key). */
export function orderSources(
  order: readonly SourceName[],
  available: Partial<Record<SourceName, VideoSource>>,
): VideoSource[] {
  return order.flatMap((name) => available[name] ?? []);
}

const TIMEOUT_MESSAGE = "Fetching this video took too long. Please try again.";

/** Rejects with a retryable timeout if `work` hasn't settled by `ms`. A late result/failure of `work` is ignored. */
function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  work.catch(() => {});
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new MediaError("timeout", TIMEOUT_MESSAGE)), ms);
  });
  return Promise.race([work, expired]).finally(() => clearTimeout(timer));
}

const GENERIC_FAILURE = "We couldn't download this video. Please try again in a moment.";

function toMediaError(error: unknown): MediaError {
  // Anything that isn't ours may carry paths, URLs or keys in its message: never surface it.
  return error instanceof MediaError ? error : new MediaError("download_failed", GENERIC_FAILURE, { cause: error });
}

/**
 * Try each source in order until one produces a video.
 *
 * - A retryable failure (blocked, timeout, vendor error, unknown) falls through to the next source.
 * - A terminal failure (unavailable, too large) stops at once.
 * - If everything fails, the most informative error is thrown, not simply the last.
 * - The shared time budget bounds the whole chain: each attempt is capped so a fallback can
 *   still run, and the chain stops early rather than overrun.
 *
 * Every attempt gets its own work dir; a failed attempt's dir is removed here, and the
 * winner's dir is removed by the returned `cleanup`.
 */
export async function acquireVideo(
  url: string,
  platform: Platform,
  sources: readonly VideoSource[],
  deps: ChainDeps = {},
): Promise<AcquiredVideo> {
  if (sources.length === 0) {
    throw new MediaError("download_failed", GENERIC_FAILURE, { cause: new Error("no video source configured") });
  }

  const now = deps.now ?? Date.now;
  const budgetMs = deps.budgetMs ?? DEFAULT_BUDGET_MS;
  const attemptTimeoutMs = deps.attemptTimeoutMs ?? DEFAULT_ATTEMPT_TIMEOUT_MS;
  const minAttemptMs = deps.minAttemptMs ?? DEFAULT_MIN_ATTEMPT_MS;
  const maxBytes = deps.maxBytes ?? MAX_DOWNLOAD_BYTES;
  const baseDir = deps.tmpDir ?? tmpdir();
  const startedAt = now();

  const failures: MediaError[] = [];

  for (const [index, source] of sources.entries()) {
    const remaining = budgetMs - (now() - startedAt);
    // Always make the first attempt; later ones only if there is a meaningful amount of time left.
    if (index > 0 && remaining < minAttemptMs) break;

    // Keep minAttemptMs in reserve for every source still to come so a slow one can't starve them.
    const reserved = minAttemptMs * (sources.length - index - 1);
    const timeoutMs = Math.max(MIN_TIMEOUT_MS, Math.min(attemptTimeoutMs, remaining - reserved));

    const workDir = await mkdtemp(path.join(baseDir, "clipalchemy-acq-"));
    const removeWorkDir = () => rm(workDir, { recursive: true, force: true }).catch(() => {});

    try {
      const file = await withDeadline(
        source.acquire(url, platform, { maxBytes, timeoutMs, workDir }),
        timeoutMs + (deps.graceMs ?? DEFAULT_GRACE_MS),
      );
      return { ...file, source: source.name, cleanup: removeWorkDir };
    } catch (error) {
      await removeWorkDir();
      const failure = toMediaError(error);
      failures.push(failure);
      deps.onAttemptFailed?.(source.name, failure);
      if (isTerminalFailure(failure)) throw failure;
    }
  }

  throw pickMostInformative(failures);
}
