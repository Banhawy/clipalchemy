import { rm } from "node:fs/promises";
import { detectPlatform, planCompression, type Platform } from "../lib";
import { createApihutSource } from "./apihut-source";
import { acquireVideo, type ChainDeps } from "./chain";
import { compressVideo, type RunCommand } from "./compress";
import { MediaError } from "./errors";
import type { Sleep } from "./retry";
import type { SourceName, VideoSource } from "./source";

export interface PrepareDeps extends Pick<ChainDeps, "budgetMs" | "attemptTimeoutMs" | "minAttemptMs" | "now" | "onAttemptFailed"> {
  /**
   * Ordered acquisition sources (see `orderSources`). When omitted, the apihut source is built
   * from `fetch` + `apiKey`, which is the pre-native behaviour.
   */
  sources?: readonly VideoSource[];
  /** apihut fetch (defaults to global fetch) and key; only used to build the default apihut source. */
  fetch?: typeof fetch;
  /** apihut API key (never logged, never in error messages). */
  apiKey?: string;
  sleep?: Sleep;
  /** Command runner for ffmpeg/ffprobe (defaults to child_process.spawn). */
  run?: RunCommand;
  tmpDir?: string;
  scrapeRetries?: number;
  scrapeBackoffMs?: number;
  downloadRetries?: number;
  downloadBackoffMs?: number;
  downloadTimeoutMs?: number;
  /** Override the 40MB download cap (mainly for tests). */
  maxDownloadBytes?: number;
}

export interface PreparedVideo {
  /** Local file ready for Gemini inline upload (<= 20MB). */
  filePath: string;
  mimeType: string;
  sizeBytes: number;
  originalSizeBytes: number;
  wasCompressed: boolean;
  platform: Platform;
  /** Which acquisition source produced the video. */
  source: SourceName;
  /** yt-dlp version when `source` is `native`. */
  downloaderVersion?: string;
  /** Removes every temp file this call created. Idempotent; never throws. */
  cleanup(): Promise<void>;
}

function defaultSources(deps: PrepareDeps): readonly VideoSource[] {
  if (deps.sources) return deps.sources;
  if (!deps.apiKey) return [];
  return [
    createApihutSource({
      fetch: deps.fetch ?? fetch,
      apiKey: deps.apiKey,
      sleep: deps.sleep,
      scrapeRetries: deps.scrapeRetries,
      scrapeBackoffMs: deps.scrapeBackoffMs,
      downloadRetries: deps.downloadRetries,
      downloadBackoffMs: deps.downloadBackoffMs,
      downloadTimeoutMs: deps.downloadTimeoutMs,
    }),
  ];
}

/**
 * Media-layer entry point: validate platform → acquire (source chain) → compress if over
 * the Gemini inline limit. Throws MediaError (with a JobFailureCode) and leaves no temp
 * files behind on failure.
 */
export async function prepareVideo(videoUrl: string, deps: PrepareDeps): Promise<PreparedVideo> {
  const platform = detectPlatform(videoUrl);
  if (!platform) {
    throw new MediaError(
      "unsupported_platform",
      "This link isn't from a supported platform (Instagram, Facebook, YouTube or TikTok).",
    );
  }

  const acquired = await acquireVideo(videoUrl, platform, defaultSources(deps), {
    tmpDir: deps.tmpDir,
    maxBytes: deps.maxDownloadBytes,
    budgetMs: deps.budgetMs,
    attemptTimeoutMs: deps.attemptTimeoutMs,
    minAttemptMs: deps.minAttemptMs,
    now: deps.now,
    onAttemptFailed: deps.onAttemptFailed,
  });

  // The compressed copy (if any) lives in tmpDir, outside the acquisition work dir.
  const extraTempFiles: string[] = [];
  const cleanup = async () => {
    await Promise.all(extraTempFiles.splice(0).map((f) => rm(f, { force: true }).catch(() => {})));
    await acquired.cleanup();
  };
  const provenance = {
    source: acquired.source,
    ...(acquired.downloaderVersion && { downloaderVersion: acquired.downloaderVersion }),
  };

  try {
    const plan = planCompression(acquired.sizeBytes);
    if (!plan) {
      return {
        filePath: acquired.filePath,
        mimeType: acquired.contentType,
        sizeBytes: acquired.sizeBytes,
        originalSizeBytes: acquired.sizeBytes,
        wasCompressed: false,
        platform,
        ...provenance,
        cleanup,
      };
    }

    const compressed = await compressVideo(acquired.filePath, plan, {
      run: deps.run,
      tmpDir: deps.tmpDir,
    });
    extraTempFiles.push(compressed.filePath);
    return {
      filePath: compressed.filePath,
      mimeType: compressed.mimeType,
      sizeBytes: compressed.sizeBytes,
      originalSizeBytes: acquired.sizeBytes,
      wasCompressed: true,
      platform,
      ...provenance,
      cleanup,
    };
  } catch (err) {
    await cleanup();
    throw err;
  }
}
