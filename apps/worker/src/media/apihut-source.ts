import type { Platform } from "../lib";
import { downloadVideo } from "./download";
import type { Sleep } from "./retry";
import { scrapeVideoUrl } from "./scrape";
import type { AcquireLimits, AcquiredFile, VideoSource } from "./source";

export interface ApihutSourceDeps {
  fetch: typeof fetch;
  /** apihut API key (never logged, never in error messages). */
  apiKey: string;
  sleep?: Sleep;
  scrapeRetries?: number;
  scrapeBackoffMs?: number;
  downloadRetries?: number;
  downloadBackoffMs?: number;
  /** Per-request download timeout (also capped by the chain's per-attempt limit). Default 60s. */
  downloadTimeoutMs?: number;
}

/**
 * The third-party fallback: apihut scrapes the page to a direct video URL, which we download
 * (guarded against private addresses, since a vendor chooses that URL). Behaviour is the
 * pre-existing scrape + download pipeline, adapted to the `VideoSource` interface.
 */
export function createApihutSource(deps: ApihutSourceDeps): VideoSource {
  return {
    name: "apihut",
    async acquire(url: string, platform: Platform, limits: AcquireLimits): Promise<AcquiredFile> {
      const directUrl = await scrapeVideoUrl(url, {
        fetch: deps.fetch,
        apiKey: deps.apiKey,
        platform,
        sleep: deps.sleep,
        retries: deps.scrapeRetries,
        backoffMs: deps.scrapeBackoffMs,
      });
      const downloaded = await downloadVideo(directUrl, {
        fetch: deps.fetch,
        sleep: deps.sleep,
        retries: deps.downloadRetries,
        backoffMs: deps.downloadBackoffMs,
        timeoutMs: Math.min(deps.downloadTimeoutMs ?? 60_000, limits.timeoutMs),
        maxBytes: limits.maxBytes,
        tmpDir: limits.workDir,
      });
      return {
        filePath: downloaded.filePath,
        sizeBytes: downloaded.sizeBytes,
        contentType: downloaded.contentType,
      };
    },
  };
}
