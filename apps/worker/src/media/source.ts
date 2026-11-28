import type { Platform } from "../lib";

/** Sources that download a video (Gemini-direct is a planning decision, not a source: see youtube-direct). */
export type SourceName = "native" | "importly" | "apihut";

/** Every source an operator can list in `VIDEO_SOURCES` (in the order they want them tried). */
export const SOURCE_NAMES = ["native", "importly", "apihut"] as const satisfies readonly SourceName[];

export interface AcquireLimits {
  /** Hard size cap in bytes; a source must not fetch more than this. */
  maxBytes: number;
  /** Time this attempt may take. The chain derives it from the shared job budget. */
  timeoutMs: number;
  /**
   * Empty directory owned by this attempt. Write every file here: the chain removes the
   * whole directory when the attempt fails, so a failed source needs no cleanup of its own.
   */
  workDir: string;
}

export interface AcquiredFile {
  filePath: string;
  sizeBytes: number;
  contentType: string;
  /** Set by the native downloader (recorded in Analysis metadata and shown on /health). */
  downloaderVersion?: string;
}

/**
 * The one interface every acquisition source implements: given a URL (already
 * platform-checked) produce a local video file, or throw a `MediaError` whose `code`
 * says why. Adding or removing a source touches only the composition root.
 */
export interface VideoSource {
  readonly name: SourceName;
  acquire(url: string, platform: Platform, limits: AcquireLimits): Promise<AcquiredFile>;
}
