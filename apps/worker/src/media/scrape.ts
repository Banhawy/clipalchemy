import { detectPlatform, type Platform } from "../lib";
import { MediaError } from "./errors";
import { backoffDelay, defaultSleep, isRetryableStatus, type Sleep } from "./retry";

export const APIHUT_ENDPOINT = "https://apihut.in/api/download/videos";

export interface ScrapeDeps {
  fetch: typeof fetch;
  apiKey: string;
  /** Extra attempts after the first (default 2 → 3 attempts total). */
  retries?: number;
  sleep?: Sleep;
  /** Base backoff; the wait before retry n (0-based) is `backoffMs * 2^n`. Default 1000. */
  backoffMs?: number;
  /** Per-request timeout. Default 30s. */
  timeoutMs?: number;
  /** Skip detection when the caller already knows the platform. */
  platform?: Platform;
}

/**
 * ---- apihut request/response shape (isolated here; ported from the old processor) ----
 * POST https://apihut.in/api/download/videos
 *   headers: Content-Type: application/json, X-Avatar-Key: <key>
 *   body:    { video_url, type: <platform> }
 *   200:     { success: number, data: [{ thumbnail, url, type }], type }
 */
export function buildApihutRequest(
  videoUrl: string,
  platform: Platform,
  apiKey: string,
): { url: string; init: RequestInit } {
  return {
    url: APIHUT_ENDPOINT,
    init: {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Avatar-Key": apiKey },
      body: JSON.stringify({ video_url: videoUrl, type: platform }),
    },
  };
}

/** Extract the direct video URL from an apihut response body, or null if absent/invalid. */
export function parseApihutResponse(json: unknown): string | null {
  if (typeof json !== "object" || json === null) return null;
  const data = (json as { data?: unknown }).data;
  if (!Array.isArray(data)) return null;
  const first: unknown = data[0];
  if (typeof first !== "object" || first === null) return null;
  const url = (first as { url?: unknown }).url;
  if (typeof url !== "string") return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

const SCRAPE_FAILED_MESSAGE =
  "We couldn't retrieve this video from the platform. Check that the link is public and try again.";

class NonRetryable extends Error {}

/**
 * Resolve a social-media URL to a direct downloadable video URL via apihut.
 * Retries network errors, timeouts, 429, 5xx and empty results with exponential
 * backoff; any other 4xx fails immediately. Failure → MediaError("scrape_failed").
 */
export async function scrapeVideoUrl(videoUrl: string, deps: ScrapeDeps): Promise<string> {
  const platform = deps.platform ?? detectPlatform(videoUrl);
  if (!platform) {
    throw new MediaError(
      "unsupported_platform",
      "This link isn't from a supported platform (Instagram, Facebook, YouTube or TikTok).",
    );
  }

  const retries = deps.retries ?? 2;
  const sleep = deps.sleep ?? defaultSleep;
  const backoffMs = deps.backoffMs ?? 1000;
  const timeoutMs = deps.timeoutMs ?? 30_000;
  const { url, init } = buildApihutRequest(videoUrl, platform, deps.apiKey);

  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(backoffDelay(backoffMs, attempt - 1));
    try {
      const res = await deps.fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) {
        const err = new Error(`apihut responded ${res.status}`);
        if (!isRetryableStatus(res.status)) throw new NonRetryable(err.message);
        throw err;
      }
      const direct = parseApihutResponse(await res.json());
      if (!direct) throw new Error("apihut returned no video url");
      return direct;
    } catch (err) {
      lastError = err;
      if (err instanceof NonRetryable) break;
    }
  }
  throw new MediaError("scrape_failed", SCRAPE_FAILED_MESSAGE, { cause: lastError });
}
