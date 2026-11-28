import {
  resolveAnalysisConfig,
  type JobFailure,
  type JobFailureCode,
  type JobRequest,
  type JobResult,
  type JobResultMetadata,
  type JobSuccess,
  type SupportedAnalysisConfig,
} from "@clipalchemy/contract";
import { shouldFallBackFromDirect, type YoutubeDirectPlan } from "../lib";
import type { PreparedVideo } from "../media";
import { isMediaError } from "../media";
import { isPipelineError } from "./errors";
import type { AnalysisOutput, AnalyzeVideoInput, AnalyzeYoutubeUrlInput } from "./gemini";
import type { BlobStore, CachedAnalysis } from "./storage";

const MB = 1024 * 1024;
const UNKNOWN_FAILURE_MESSAGE = "Something went wrong while analyzing this video. Please try again.";

export interface Logger {
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
}

export interface ProcessJobDeps {
  prepareVideo(videoUrl: string): Promise<PreparedVideo>;
  /** `config` is always a supported config here; model/apiKey are bound by the composition root. */
  analyzeVideo(input: Pick<AnalyzeVideoInput, "filePath" | "mimeType" | "config">): Promise<AnalysisOutput>;
  /**
   * YouTube-direct (optional; absent = feature off): a plan for URLs Gemini can fetch itself.
   * When a plan exists and `analyzeUrl` is set, the job skips download, compression and video
   * upload. Any rejection falls back to the normal `prepareVideo` path.
   */
  planDirect?(videoUrl: string): YoutubeDirectPlan | null;
  analyzeUrl?(input: Pick<AnalyzeYoutubeUrlInput, "url" | "config">): Promise<AnalysisOutput>;
  /** Resolves a JPEG, or null on failure (never throws in the real implementation). */
  extractThumbnail(videoPath: string): Promise<Buffer | null>;
  store: BlobStore;
  now(): Date;
  logger?: Logger;
}

const consoleLogger: Logger = {
  info: (m, f) => console.info(m, f ?? ""),
  warn: (m, f) => console.warn(m, f ?? ""),
};

/** Log only non-sensitive facts about an error (no message: it may embed URLs or keys). */
const errFields = (err: unknown) => ({
  error: err instanceof Error ? err.name : typeof err,
  ...(isMediaError(err) || isPipelineError(err) ? { code: err.code } : {}),
});

const failure = (analysisId: string, reason: string, code: JobFailureCode): JobFailure => ({
  success: false,
  analysisId,
  reason,
  code,
});

/**
 * The whole worker pipeline for one job, over injected dependencies:
 *
 *   resolve config → cache lookup → prepare video → Gemini → thumbnail →
 *   upload video + thumbnail → (background) cache write → JobSuccess
 *
 * Never throws: every failure becomes a schema-valid `JobFailure`. The prepared
 * video's temp files are ALWAYS cleaned up. Charging is NOT decided here — the
 * result only reports `metadata.cached` so the caller can charge once, on a
 * genuine new completion.
 */
export async function processJob(job: JobRequest, deps: ProcessJobDeps): Promise<JobResult> {
  const log = deps.logger ?? consoleLogger;
  const startedAt = deps.now().getTime();
  const durationMs = () => Math.max(0, deps.now().getTime() - startedAt);

  let prepared: PreparedVideo | undefined;
  try {
    const config = resolveAnalysisConfig(job.type, job.promptTemplate);
    if (!config.supported) return failure(job.analysisId, config.reason, "unsupported_type");

    // Cache first: a lookup failure is just a miss.
    const cached = await readCache(deps, job.videoUrl, config.prompt, log);
    if (cached) {
      return {
        success: true,
        analysisId: job.analysisId,
        title: cached.title,
        output: cached.output,
        ...(cached.thumbnailUrl && { thumbnailUrl: cached.thumbnailUrl }),
        ...(cached.videoUrl && { videoUrl: cached.videoUrl }),
        ...(cached.ingredients && { ingredients: cached.ingredients }),
        ...(cached.transcriptEnglish && { transcriptEnglish: cached.transcriptEnglish }),
        ...(cached.transcriptOtherLanguage && { transcriptOtherLanguage: cached.transcriptOtherLanguage }),
        metadata: {
          cached: true,
          model: cached.model,
          ...(cached.mimeType && { mimeType: cached.mimeType }),
          processedAt: deps.now().toISOString(),
          cachedAt: cached.cachedAt,
          durationMs: durationMs(),
        },
      } satisfies JobSuccess;
    }

    const direct = await tryDirect(deps, job.videoUrl, config, log);
    if (direct) {
      const processedAt = deps.now().toISOString();
      const result: JobSuccess = {
        success: true,
        analysisId: job.analysisId,
        title: direct.analysis.title,
        output: direct.analysis.output,
        // No video is downloaded, so none is stored; YouTube serves the thumbnail.
        thumbnailUrl: direct.plan.thumbnailUrl,
        ...(direct.analysis.ingredients && { ingredients: direct.analysis.ingredients }),
        ...(direct.analysis.transcriptEnglish && { transcriptEnglish: direct.analysis.transcriptEnglish }),
        ...(direct.analysis.transcriptOtherLanguage && {
          transcriptOtherLanguage: direct.analysis.transcriptOtherLanguage,
        }),
        metadata: {
          cached: false,
          model: direct.analysis.model,
          processedAt,
          durationMs: durationMs(),
          source: "gemini-direct",
        },
      };
      writeCacheInBackground(deps, job.videoUrl, config.prompt, toCacheEntry(result, processedAt), log);
      return result;
    }

    prepared = await deps.prepareVideo(job.videoUrl);
    const analysis = await deps.analyzeVideo({
      filePath: prepared.filePath,
      mimeType: prepared.mimeType,
      config,
    });

    const media = await uploadMedia(deps, job.videoUrl, prepared, log);

    const processedAt = deps.now().toISOString();
    const result: JobSuccess = {
      success: true,
      analysisId: job.analysisId,
      title: analysis.title,
      output: analysis.output,
      ...(media.thumbnailUrl && { thumbnailUrl: media.thumbnailUrl }),
      ...(media.videoUrl && { videoUrl: media.videoUrl }),
      ...(analysis.ingredients && { ingredients: analysis.ingredients }),
      ...(analysis.transcriptEnglish && { transcriptEnglish: analysis.transcriptEnglish }),
      ...(analysis.transcriptOtherLanguage && { transcriptOtherLanguage: analysis.transcriptOtherLanguage }),
      metadata: buildMetadata(analysis.model, prepared, processedAt, durationMs()),
    };

    // A missing thumbnail is permanent (ffmpeg couldn't produce one), but a failed
    // *upload* is transient: caching it would pin "no video/thumbnail" onto every
    // future hit, so skip the cache write and let the next request heal it.
    if (!media.uploadFailed) {
      writeCacheInBackground(deps, job.videoUrl, config.prompt, toCacheEntry(result, processedAt), log);
    }
    return result;
  } catch (err) {
    return toFailure(job.analysisId, err, log);
  } finally {
    // Every path — success or failure — releases the temp files.
    if (prepared) await prepared.cleanup().catch(() => {});
  }
}

/**
 * YouTube-direct attempt. Returns null (→ normal download path) when there is no plan, the
 * feature is off, or Gemini rejects the URL for any reason except a timeout. A timeout
 * rethrows: the model call already used its share of the job budget.
 */
async function tryDirect(
  deps: ProcessJobDeps,
  videoUrl: string,
  config: SupportedAnalysisConfig,
  log: Logger,
): Promise<{ plan: YoutubeDirectPlan; analysis: AnalysisOutput } | null> {
  const plan = deps.planDirect?.(videoUrl) ?? null;
  if (!plan || !deps.analyzeUrl) return null;
  try {
    return { plan, analysis: await deps.analyzeUrl({ url: plan.url, config }) };
  } catch (err) {
    if (!shouldFallBackFromDirect(err)) throw err;
    log.warn("youtube-direct was rejected; falling back to download", errFields(err));
    return null;
  }
}

async function readCache(
  deps: ProcessJobDeps,
  videoUrl: string,
  prompt: string,
  log: Logger,
): Promise<CachedAnalysis | null> {
  try {
    return await deps.store.getCache(videoUrl, prompt);
  } catch (err) {
    log.warn("analysis cache read failed; treating as miss", errFields(err));
    return null;
  }
}

/**
 * Thumbnail + uploads. DECISION: no upload failure fails the job. The Output
 * (markdown) is the product and has already cost a model call; the stored video
 * and thumbnail are conveniences, so on failure their URLs are simply absent.
 * (`upload_failed` therefore isn't emitted by the worker today.)
 */
async function uploadMedia(
  deps: ProcessJobDeps,
  sourceUrl: string,
  prepared: PreparedVideo,
  log: Logger,
): Promise<{ videoUrl?: string; thumbnailUrl?: string; uploadFailed: boolean }> {
  const thumbnail = await deps.extractThumbnail(prepared.filePath).catch((err: unknown) => {
    log.warn("thumbnail extraction failed", errFields(err));
    return null;
  });

  const [video, thumb] = await Promise.allSettled([
    deps.store.putVideo(sourceUrl, prepared.filePath, prepared.mimeType),
    thumbnail ? deps.store.putThumbnail(sourceUrl, thumbnail) : Promise.resolve(undefined),
  ]);

  let uploadFailed = false;
  if (video.status === "rejected") {
    uploadFailed = true;
    log.warn("video upload failed", errFields(video.reason));
  }
  if (thumb.status === "rejected") {
    uploadFailed = true;
    log.warn("thumbnail upload failed", errFields(thumb.reason));
  }
  return {
    videoUrl: video.status === "fulfilled" ? video.value : undefined,
    thumbnailUrl: thumb.status === "fulfilled" ? thumb.value : undefined,
    uploadFailed,
  };
}

/** Fire-and-forget; a failure (sync or async) is logged and never reaches the job result. */
function writeCacheInBackground(
  deps: ProcessJobDeps,
  videoUrl: string,
  prompt: string,
  entry: CachedAnalysis,
  log: Logger,
): void {
  void (async () => {
    try {
      await deps.store.putCache(videoUrl, prompt, entry);
    } catch (err) {
      log.warn("analysis cache write failed", errFields(err));
    }
  })();
}

function toCacheEntry(result: JobSuccess, cachedAt: string): CachedAnalysis {
  return {
    title: result.title,
    output: result.output,
    model: result.metadata.model,
    ...(result.ingredients && { ingredients: result.ingredients }),
    ...(result.transcriptEnglish && { transcriptEnglish: result.transcriptEnglish }),
    ...(result.transcriptOtherLanguage && { transcriptOtherLanguage: result.transcriptOtherLanguage }),
    ...(result.thumbnailUrl && { thumbnailUrl: result.thumbnailUrl }),
    ...(result.videoUrl && { videoUrl: result.videoUrl }),
    ...(result.metadata.mimeType && { mimeType: result.metadata.mimeType }),
    cachedAt,
  };
}

function buildMetadata(
  model: string,
  prepared: PreparedVideo,
  processedAt: string,
  durationMs: number,
): JobResultMetadata {
  return {
    cached: false,
    model,
    mimeType: prepared.mimeType,
    processedAt,
    durationMs,
    source: prepared.source,
    ...(prepared.downloaderVersion && { downloaderVersion: prepared.downloaderVersion }),
    compression: {
      wasCompressed: prepared.wasCompressed,
      originalSizeMb: prepared.originalSizeBytes / MB,
      finalSizeMb: prepared.sizeBytes / MB,
      // final / original: 1 = untouched, 0.2 = shrunk to a fifth. Guard against a 0 (schema requires > 0).
      compressionRatio:
        prepared.originalSizeBytes > 0 && prepared.sizeBytes > 0 ? prepared.sizeBytes / prepared.originalSizeBytes : 1,
    },
  };
}

function toFailure(analysisId: string, err: unknown, log: Logger): JobFailure {
  if (isMediaError(err) || isPipelineError(err)) {
    log.warn("job failed", errFields(err));
    return failure(analysisId, err.message, err.code);
  }
  // Unknown errors may carry stacks, URLs or secrets: log the kind, never surface the message.
  log.warn("job failed with an unexpected error", errFields(err));
  return failure(analysisId, UNKNOWN_FAILURE_MESSAGE, "unknown");
}
