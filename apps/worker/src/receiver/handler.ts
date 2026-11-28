import {
  JobRequestSchema,
  JobResultSchema,
  type JobFailureCode,
  type JobRequest,
  type JobSuccess,
} from "@clipalchemy/contract";
import {
  IllegalTransitionError,
  completeAnalysis,
  failAnalysis,
  markProcessing,
  type AnalysisDb,
  type CompleteAnalysisInput,
  type JsonInput,
} from "@clipalchemy/db";
import type { Processor } from "./stub-processor";

/**
 * Framework-free handler for `POST /jobs`, the QStash delivery endpoint.
 *
 * Response-status contract with QStash (it retries on 5xx / timeouts / most non-2xx):
 *
 *   401  missing/invalid signature       — no side effects at all
 *   400  body is not a valid JobRequest   — malformed forever; retrying cannot help
 *   422  Analysis id does not exist       — web commits the row before enqueueing, so this is
 *                                           permanent; we discard + log (no row to mark failed)
 *   200  handled: complete | failed | already terminal (idempotent redelivery no-op)
 *   500  infrastructure failure (DB unreachable, verifier broken) — QStash retries
 *
 * 4xx discard responses also carry `Upstash-NonRetryable-Error: true` (QStash's documented
 * opt-out from retries; harmless if ignored because every path here is idempotent).
 *
 * Redelivery while the Analysis is `processing` (QStash retried after a worker crash/timeout):
 * we deliberately RE-RUN the job rather than skipping it, otherwise a crashed worker would
 * leave the Analysis stuck in `processing` forever. If the original attempt is in fact still
 * alive, both may finish; `completeAnalysis` is guarded (status-conditional update inside a
 * transaction), so only one completion is written and the credit is charged once.
 */

export interface JobHandlerRequest {
  method: string;
  /** Request path; any query string is ignored. */
  path: string;
  headers: Readonly<Record<string, string | string[] | undefined>>;
  /** Body exactly as received (signature verification needs the raw bytes-as-string). */
  rawBody: string;
}

export interface JobHandlerResponse {
  status: number;
  body: Record<string, unknown>;
  headers?: Record<string, string>;
}

export interface Logger {
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
}

export interface JobHandlerDeps {
  /** Resolves true for a valid QStash signature; false → 401; throws → 500 (fail closed). */
  verify: (input: { rawBody: string; signature: string }) => Promise<boolean>;
  db: AnalysisDb;
  processor: Processor;
  log: Logger;
}

export const JOBS_PATH = "/jobs";
/** Stored in `Analysis.failureReason` (shown to users) — never derived from an exception. */
export const INTERNAL_FAILURE_REASON = "Something went wrong while analyzing this video. Please try again.";
export const INVALID_RESULT_REASON = "The analysis produced an unusable result. Please try again.";
const MAX_FAILURE_REASON_LENGTH = 500;

const NON_RETRYABLE = { "upstash-nonretryable-error": "true" } as const;

function header(headers: JobHandlerRequest["headers"], name: string): string | undefined {
  const value = headers[name] ?? headers[name.toLowerCase()];
  return Array.isArray(value) ? value[0] : value;
}

/** Strip anything that could carry secrets/stack frames; only the error class + message go to logs. */
function describeError(error: unknown): { name: string; message: string } {
  if (error instanceof Error) return { name: error.name, message: error.message };
  return { name: "NonError", message: String(error) };
}

/** Round-trip through JSON so `undefined` optional fields disappear and the value is `JsonInput`. */
function toJson<T>(value: T): JsonInput {
  return JSON.parse(JSON.stringify(value)) as JsonInput;
}

/** The coarse failure categories operators chart (blocked, unavailable, too large, timeout, unknown). */
export type FailureCategory = "blocked" | "unavailable" | "too_large" | "timeout" | "unknown";

const CATEGORY_BY_CODE: Partial<Record<JobFailureCode, FailureCategory>> = {
  platform_blocked: "blocked",
  video_unavailable: "unavailable",
  video_too_large: "too_large",
  timeout: "timeout",
};

/** Pure. What is recorded on a failed Analysis alongside the user-facing reason. */
export function failureMetadata(code: JobFailureCode | undefined): JsonInput {
  return { failureCode: code ?? "unknown", failureCategory: (code && CATEGORY_BY_CODE[code]) ?? "unknown" };
}

function toCompleteInput(result: JobSuccess): CompleteAnalysisInput {
  return {
    title: result.title,
    output: result.output,
    cached: result.metadata.cached,
    thumbnailUrl: result.thumbnailUrl ?? null,
    videoUrl: result.videoUrl ?? null,
    mimeType: result.metadata.mimeType ?? null,
    hasThumbnail: Boolean(result.thumbnailUrl),
    ...(result.ingredients !== undefined && { ingredients: toJson(result.ingredients) }),
    transcriptEnglish: result.transcriptEnglish ?? null,
    transcriptOtherLanguage: result.transcriptOtherLanguage ?? null,
    metadata: toJson(result.metadata),
  };
}

export function createJobHandler(deps: JobHandlerDeps) {
  const { verify, db, processor, log } = deps;

  const infrastructureError = (stage: string, error: unknown, analysisId?: string): JobHandlerResponse => {
    log.error("job infrastructure error; asking QStash to retry", { stage, analysisId, error: describeError(error) });
    return { status: 500, body: { error: "temporarily_unavailable" } };
  };

  /** Record a terminal failure. Returns a 500 response only if the DB itself is down. */
  const recordFailure = async (
    analysisId: string,
    reason: string,
    code?: JobFailureCode,
  ): Promise<JobHandlerResponse> => {
    try {
      const outcome = await failAnalysis(db, analysisId, reason.slice(0, MAX_FAILURE_REASON_LENGTH), {
        metadata: failureMetadata(code),
      });
      log.info("job failed", { analysisId, outcome: outcome.outcome });
      return { status: 200, body: { ok: true, outcome: "failed" } };
    } catch (error) {
      return infrastructureError("failAnalysis", error, analysisId);
    }
  };

  return async function handleJobRequest(req: JobHandlerRequest): Promise<JobHandlerResponse> {
    const path = req.path.split("?")[0] ?? "";
    if (path !== JOBS_PATH) return { status: 404, body: { error: "not_found" } };
    if (req.method !== "POST") {
      return { status: 405, body: { error: "method_not_allowed" }, headers: { allow: "POST" } };
    }

    // 1. Authenticate before looking at the payload or touching the DB.
    const signature = header(req.headers, "upstash-signature");
    if (!signature) {
      log.warn("rejected unsigned job request");
      return { status: 401, body: { error: "unauthorized" } };
    }
    let verified: boolean;
    try {
      verified = await verify({ rawBody: req.rawBody, signature });
    } catch (error) {
      return infrastructureError("verify", error);
    }
    if (!verified) {
      log.warn("rejected job request with invalid signature");
      return { status: 401, body: { error: "unauthorized" } };
    }

    // 2. Validate the payload.
    let json: unknown;
    try {
      json = JSON.parse(req.rawBody);
    } catch {
      return { status: 400, body: { error: "invalid_json" }, headers: NON_RETRYABLE };
    }
    const parsed = JobRequestSchema.safeParse(json);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
      log.warn("rejected malformed job", { issues });
      return { status: 400, body: { error: "invalid_job", issues }, headers: NON_RETRYABLE };
    }
    const job: JobRequest = parsed.data;
    const { analysisId } = job;

    // 3. pending → processing (also tells us unknown / already-terminal / redelivered).
    try {
      const started = await markProcessing(db, analysisId);
      switch (started.outcome) {
        case "not_found":
          log.warn("discarding job for unknown Analysis", { analysisId });
          return { status: 422, body: { error: "analysis_not_found" }, headers: NON_RETRYABLE };
        case "already_terminal":
          log.info("duplicate delivery for terminal Analysis; no-op", { analysisId, status: started.status });
          return { status: 200, body: { ok: true, outcome: "already_terminal", status: started.status } };
        case "already_processing":
          log.info("redelivery while processing; re-running job", { analysisId });
          break;
        case "started":
          break;
      }
    } catch (error) {
      return infrastructureError("markProcessing", error, analysisId);
    }

    // 4. Run the processor. Unexpected throws terminally fail the Analysis (no endless retries).
    let rawResult: unknown;
    try {
      rawResult = await processor(job);
    } catch (error) {
      log.error("processor threw", { analysisId, error: describeError(error) });
      return recordFailure(analysisId, INTERNAL_FAILURE_REASON);
    }

    const result = JobResultSchema.safeParse(rawResult);
    if (!result.success) {
      log.error("processor returned an invalid result", { analysisId, issues: result.error.issues.length });
      return recordFailure(analysisId, INVALID_RESULT_REASON);
    }
    if (!result.data.success) return recordFailure(analysisId, result.data.reason, result.data.code);

    // 5. Persist the Output (idempotent, charge-once — see completeAnalysis).
    try {
      const completed = await completeAnalysis(db, analysisId, toCompleteInput(result.data));
      log.info("job complete", { analysisId, outcome: completed.outcome });
      return { status: 200, body: { ok: true, outcome: completed.outcome } };
    } catch (error) {
      if (error instanceof IllegalTransitionError) {
        // Analysis became `failed` underneath us (e.g. a racing delivery); nothing left to do.
        log.warn("completion rejected by state machine; no-op", { analysisId, from: error.from });
        return { status: 200, body: { ok: true, outcome: "already_terminal" } };
      }
      return infrastructureError("completeAnalysis", error, analysisId);
    }
  };
}

export type JobHandler = ReturnType<typeof createJobHandler>;
