import type { JobFailureCode } from "@clipalchemy/contract";
import type { Platform } from "../lib";
import { downloadVideo } from "./download";
import { MediaError } from "./errors";
import { defaultSleep, type Sleep } from "./retry";
import type { AcquireLimits, AcquiredFile, VideoSource } from "./source";

/**
 * Importly (https://www.importly.io) acquisition source: a paid third-party API that
 * fetches the video on its side (so our VPS's IP is not what the platform sees) and hands
 * back a signed download link.
 *
 * ---- Importly request/response shape (isolated here; from https://www.importly.io/docs) ----
 * POST {base}/import                    Authorization: Bearer <key>, JSON body (see below)
 *   200 { success: true, data: { jobId, status: "queued" } }
 *   4xx/5xx { success: false, error, code, ... }   (400 INVALID_URL, 401 UNAUTHORIZED,
 *                                                    402 INSUFFICIENT_BALANCE, 429 RATE_LIMITED, 500 INTERNAL_ERROR)
 * GET  {base}/import/status?id=<jobId>  -> HTTP 200 for every job state:
 *   { success: true, data: { status: "queued" | "running" } }
 *   { success: true, data: { status: "completed", result: { mediaUrl, fileSizeBytes, ... } } }
 *   { success: true, data: { status: "failed", code, message } }      // `success` stays true
 * `mediaUrl` is a signed storage URL (valid 7 days, no auth header). Billing: $0.002/MB downloaded,
 * $0.01 minimum; failed imports are free except FILE_TOO_LARGE.
 *
 * Not verified against the live API (no key was available when this was written): confirm the
 * shapes above with a real call, and that the file is an mp4, before relying on it.
 */
export const IMPORTLY_BASE_URL = "https://api.importly.io";

const MB = 1024 * 1024;
const PRICE_PER_MB_DOLLARS = 0.002;
const MIN_COST_DOLLARS = 0.01;

export type ImportlyVideoQuality = "lowest" | "144p" | "240p" | "360p" | "480p" | "720p" | "1080p" | "best";

/** Pure: the exact request for a job. `maxCostDollars` is the only cap Importly offers, so derive it from the byte cap. */
export function buildImportlyRequest(
  videoUrl: string,
  apiKey: string,
  maxBytes: number,
  videoQuality: ImportlyVideoQuality,
  baseUrl: string = IMPORTLY_BASE_URL,
): { url: string; init: RequestInit & { body: string } } {
  const maxCostDollars = Math.max(MIN_COST_DOLLARS, Math.ceil(maxBytes / MB) * PRICE_PER_MB_DOLLARS);
  return {
    url: `${baseUrl}/import`,
    init: {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        url: videoUrl,
        includeVideo: true,
        includeAudio: true,
        videoQuality,
        // H.264/AAC: what Gemini and ffmpeg handle best (default can be AV1/VP9).
        compatibleCodecs: true,
        // Rounded so float noise (0.08000000000000002) doesn't reach the API.
        maxCostDollars: Math.round(maxCostDollars * 1000) / 1000,
      }),
    },
  };
}

export type ImportlyStatus =
  | { state: "pending" }
  | { state: "completed"; mediaUrl: string; fileSizeBytes?: number }
  | { state: "failed"; code: string | undefined };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Pure: a status response body → our view of it, or null when it isn't a recognisable status. */
export function parseImportlyStatus(json: unknown): ImportlyStatus | null {
  if (!isRecord(json) || !isRecord(json.data)) return null;
  const { status, result, code } = json.data;

  if (status === "queued" || status === "running") return { state: "pending" };
  if (status === "failed") return { state: "failed", code: typeof code === "string" ? code : undefined };
  if (status === "completed" && isRecord(result) && typeof result.mediaUrl === "string") {
    try {
      const protocol = new URL(result.mediaUrl).protocol;
      if (protocol !== "https:" && protocol !== "http:") return null;
    } catch {
      return null;
    }
    const size = result.fileSizeBytes;
    return {
      state: "completed",
      mediaUrl: result.mediaUrl,
      ...(typeof size === "number" && Number.isFinite(size) && size >= 0 && { fileSizeBytes: size }),
    };
  }
  return null;
}

export interface ImportlyFailure {
  code: JobFailureCode;
  /** Safe to show to the end user. Vendor text is never copied. */
  message: string;
  terminal: boolean;
}

const MESSAGES = {
  blocked:
    "The platform blocked our request for this video. This isn't a problem with your link; please try again later.",
  unavailable:
    "This video is unavailable: it may be private, removed, or restricted by age or region. Check the link.",
  unsupported: "We couldn't find a single video at this link. Paste a link to one video post.",
  tooLarge: "This video is too large to analyze (limit 40MB). Try a shorter clip.",
  timeout: "Fetching this video took too long. Please try again.",
  failed: "We couldn't download this video. Please try again in a moment.",
} as const;

/**
 * Pure: an Importly error code (failed job or HTTP error body) → our failure code, a safe message
 * and whether the chain should stop. Operator problems (balance, bad key, rate limit) and unknown
 * codes are retryable: another source may still succeed, and nothing is the user's fault.
 */
export function classifyImportlyCode(code: string | undefined): ImportlyFailure {
  switch (code) {
    case "SOURCE_THROTTLED":
    case "AUTH_REQUIRED":
      return { code: "platform_blocked", message: MESSAGES.blocked, terminal: false };
    case "VIDEO_PRIVATE":
    case "VIDEO_UNAVAILABLE":
    case "AGE_RESTRICTED":
    case "GEO_BLOCKED":
      return { code: "video_unavailable", message: MESSAGES.unavailable, terminal: true };
    case "PLAYLIST_NOT_SUPPORTED":
    case "LIVE_NOT_SUPPORTED":
    case "INVALID_URL":
      return { code: "unsupported_platform", message: MESSAGES.unsupported, terminal: true };
    case "FILE_TOO_LARGE":
    case "MAX_COST_EXCEEDED":
      return { code: "video_too_large", message: MESSAGES.tooLarge, terminal: true };
    default:
      return { code: "download_failed", message: MESSAGES.failed, terminal: false };
  }
}

function fail(code: string | undefined, detail: string): MediaError {
  const c = classifyImportlyCode(code);
  // The cause carries our own short label only: vendor messages and URLs stay out of logs.
  return new MediaError(c.code, c.message, { cause: new Error(`importly: ${detail}`), terminal: c.terminal });
}

export interface ImportlySourceDeps {
  fetch: typeof fetch;
  /** Importly API key (never logged, never in error messages). */
  apiKey: string;
  /** Ceiling for the video quality (a smaller file is cheaper and plenty for analysis). Default 480p. */
  videoQuality?: ImportlyVideoQuality;
  /** Wait between status polls. Default 2s. */
  pollIntervalMs?: number;
  sleep?: Sleep;
  /** Clock in ms (injectable for tests). */
  now?: () => number;
  baseUrl?: string;
}

const REQUEST_TIMEOUT_MS = 15_000;
const MAX_CONSECUTIVE_POLL_ERRORS = 3;
/** Time kept back for the file download once the job is done. */
const DOWNLOAD_RESERVE_MS = 15_000;

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return undefined;
  }
}

/**
 * Submit → poll → download. The whole sequence honours `limits.timeoutMs`; the signed `mediaUrl` is
 * fetched through the same SSRF-guarded downloader as any vendor-chosen URL, without our API key.
 */
export function createImportlySource(deps: ImportlySourceDeps): VideoSource {
  const sleep = deps.sleep ?? defaultSleep;
  const now = deps.now ?? Date.now;
  const pollIntervalMs = deps.pollIntervalMs ?? 2_000;
  const quality = deps.videoQuality ?? "480p";
  const baseUrl = deps.baseUrl ?? IMPORTLY_BASE_URL;
  const authHeaders = { Authorization: `Bearer ${deps.apiKey}` };

  const call = async (url: string, init: RequestInit): Promise<Response> => {
    try {
      return await deps.fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    } catch (cause) {
      // Never forward the raw error: it can echo request headers.
      throw fail(undefined, `request failed (${(cause as Error)?.name ?? "error"})`);
    }
  };

  return {
    name: "importly",
    async acquire(videoUrl: string, _platform: Platform, limits: AcquireLimits): Promise<AcquiredFile> {
      const deadline = now() + limits.timeoutMs;
      const pollDeadline = deadline - Math.min(DOWNLOAD_RESERVE_MS, limits.timeoutMs / 4);

      // 1. Submit.
      const request = buildImportlyRequest(videoUrl, deps.apiKey, limits.maxBytes, quality, baseUrl);
      const submitted = await call(request.url, request.init);
      const submittedBody = await readJson(submitted);
      if (!submitted.ok) {
        const code = isRecord(submittedBody) && typeof submittedBody.code === "string" ? submittedBody.code : undefined;
        throw fail(code, `import rejected (HTTP ${submitted.status}${code ? ` ${code}` : ""})`);
      }
      const jobId = isRecord(submittedBody) && isRecord(submittedBody.data) ? submittedBody.data.jobId : undefined;
      if (typeof jobId !== "string" || !jobId) throw fail(undefined, "import accepted without a job id");

      // 2. Poll.
      let completed: Extract<ImportlyStatus, { state: "completed" }> | undefined;
      let consecutiveErrors = 0;
      while (!completed) {
        if (now() >= pollDeadline) throw new MediaError("timeout", MESSAGES.timeout, { cause: new Error("importly: job did not finish in time"), terminal: false });
        await sleep(pollIntervalMs);

        let res: Response;
        try {
          res = await call(`${baseUrl}/import/status?id=${encodeURIComponent(jobId)}`, { method: "GET", headers: authHeaders });
        } catch (err) {
          if (++consecutiveErrors >= MAX_CONSECUTIVE_POLL_ERRORS) throw err;
          continue;
        }
        if (res.status === 404 || res.status === 401) throw fail(undefined, `status check rejected (HTTP ${res.status})`);
        if (!res.ok) {
          void res.body?.cancel().catch(() => {});
          if (++consecutiveErrors >= MAX_CONSECUTIVE_POLL_ERRORS) throw fail(undefined, `status check failing (HTTP ${res.status})`);
          continue;
        }
        const status = parseImportlyStatus(await readJson(res));
        if (!status) throw fail(undefined, "unrecognised status response");
        consecutiveErrors = 0;
        if (status.state === "failed") throw fail(status.code, `job failed (${status.code ?? "no code"})`);
        if (status.state === "completed") completed = status;
      }

      // 3. Download the signed file (guarded, size-capped, no API key).
      if (completed.fileSizeBytes !== undefined && completed.fileSizeBytes > limits.maxBytes) {
        throw fail("FILE_TOO_LARGE", "file over the size cap");
      }
      const downloaded = await downloadVideo(completed.mediaUrl, {
        fetch: deps.fetch,
        sleep: deps.sleep,
        retries: 1,
        timeoutMs: Math.max(5_000, deadline - now()),
        maxBytes: limits.maxBytes,
        tmpDir: limits.workDir,
      });
      return { filePath: downloaded.filePath, sizeBytes: downloaded.sizeBytes, contentType: downloaded.contentType };
    },
  };
}
