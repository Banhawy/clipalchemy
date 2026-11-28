import { loadAcquisitionConfig, type AcquisitionConfig } from "../config";
import { planYoutubeDirect, detectPlatform } from "../lib";
import {
  createApihutSource,
  createImportlySource,
  createNativeSource,
  orderSources,
  prepareVideo,
  type NativeSourceDeps,
  type VideoSource,
} from "../media";
import { analyzeVideo, analyzeYoutubeUrl, DEFAULT_GEMINI_MODEL } from "./gemini";
import type { Logger, ProcessJobDeps } from "./process-job";
import { createVercelBlobStore } from "./storage";
import { extractThumbnail } from "./thumbnail";

export type Env = Record<string, string | undefined>;

/** Required for the real processor. `APIHUT_API_KEY` is optional (it only enables the apihut source). */
export const REQUIRED_ENV = ["GEMINI_API_KEY", "BLOB_READ_WRITE_TOKEN"] as const;

/** The native source plus the pieces the server entrypoint needs (version for /health, optional update). */
export function createSources(config: AcquisitionConfig, fetchImpl: typeof fetch = fetch, native?: NativeSourceDeps) {
  const nativeSource = createNativeSource({
    binary: config.ytdlpPath,
    cookiesFile: config.cookiesFile,
    proxy: config.proxy,
    ...native,
  });
  const importlySource = config.importlyApiKey
    ? createImportlySource({ fetch: fetchImpl, apiKey: config.importlyApiKey })
    : undefined;
  const apihutSource = config.apihutApiKey
    ? createApihutSource({ fetch: fetchImpl, apiKey: config.apihutApiKey })
    : undefined;
  const sources: VideoSource[] = orderSources(config.sourceOrder, {
    native: nativeSource,
    ...(importlySource && { importly: importlySource }),
    ...(apihutSource && { apihut: apihutSource }),
  });
  return { sources, native: nativeSource };
}

/**
 * Composition root: wires the real implementations from an env object (the
 * caller passes `process.env`; modules never read it themselves). Throws one
 * clear error naming EVERY missing required variable.
 *
 * Optional: `GEMINI_MODEL` (default `gemini-2.5-flash-lite`), plus the acquisition settings
 * documented in `acquisition-config.ts` (source order, apihut key, cookies, proxy, timeouts,
 * YouTube-direct).
 */
export function createProcessJobDeps(env: Env, logger?: Logger): ProcessJobDeps {
  const value = (name: string) => env[name]?.trim() || undefined;

  const missing = REQUIRED_ENV.filter((name) => !value(name));
  if (missing.length > 0) {
    throw new Error(`Missing required environment variable(s): ${missing.join(", ")}`);
  }
  const acquisition = loadAcquisitionConfig(env);
  const geminiApiKey = value("GEMINI_API_KEY")!;
  const blobToken = value("BLOB_READ_WRITE_TOKEN")!;
  const model = value("GEMINI_MODEL") ?? DEFAULT_GEMINI_MODEL;
  const { sources } = createSources(acquisition);

  return {
    prepareVideo: (videoUrl) =>
      prepareVideo(videoUrl, {
        sources,
        attemptTimeoutMs: acquisition.attemptTimeoutMs,
        // Failed attempts are logged by source and code only: never the URL or raw downloader output.
        onAttemptFailed: (source, error) =>
          logger?.warn("video source failed", { source, code: error.code }),
      }),
    analyzeVideo: (input) => analyzeVideo({ ...input, apiKey: geminiApiKey, model }),
    ...(acquisition.youtubeDirect && {
      planDirect: (videoUrl: string) =>
        planYoutubeDirect(videoUrl, { platform: detectPlatform(videoUrl), enabled: true }),
      analyzeUrl: (input: Parameters<NonNullable<ProcessJobDeps["analyzeUrl"]>>[0]) =>
        analyzeYoutubeUrl({ ...input, apiKey: geminiApiKey, model }),
    }),
    extractThumbnail: (videoPath) => extractThumbnail(videoPath),
    store: createVercelBlobStore(blobToken),
    now: () => new Date(),
  };
}
