import { CONTRACT_VERSION } from "@clipalchemy/contract";

export interface HealthOptions {
  /** yt-dlp version in use, when the native downloader is available. */
  downloaderVersion?: string | undefined;
}

/**
 * Body returned from the worker's `/health` endpoint. Kept as a pure function so
 * it can be unit-tested without starting the HTTP server.
 */
export function healthPayload(options: HealthOptions = {}) {
  return {
    status: "ok" as const,
    contract: CONTRACT_VERSION,
    ...(options.downloaderVersion && { downloader: { name: "yt-dlp" as const, version: options.downloaderVersion } }),
  };
}
