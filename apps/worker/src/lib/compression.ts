const MB = 1024 * 1024;

/** Gemini inline-data input limit; larger videos must be compressed first. */
export const GEMINI_INLINE_LIMIT_BYTES = 20 * MB;
/** Downloads larger than this are rejected outright. */
export const MAX_DOWNLOAD_BYTES = 40 * MB;
/** Compression aims below the hard limit to leave headroom. */
export const COMPRESSION_TARGET_RATIO = 0.9;

export interface CompressionPlan {
  /** Desired output size in bytes (~90% of the Gemini inline limit). */
  targetBytes: number;
  videoCodec: "libx264";
  audioCodec: "aac";
  /** Output height in pixels (480p). */
  height: number;
  fps: number;
  crf: number;
}

/**
 * Decide whether a video of `sizeBytes` needs compressing for Gemini.
 * Returns null when it already fits (<= 20 MB), otherwise the ffmpeg plan.
 * Throws RangeError for negative / NaN / infinite sizes.
 */
export function planCompression(sizeBytes: number): CompressionPlan | null {
  if (!Number.isFinite(sizeBytes) || sizeBytes < 0) {
    throw new RangeError(`Invalid size in bytes: ${sizeBytes}`);
  }
  if (sizeBytes <= GEMINI_INLINE_LIMIT_BYTES) return null;
  return {
    targetBytes: Math.floor(GEMINI_INLINE_LIMIT_BYTES * COMPRESSION_TARGET_RATIO),
    videoCodec: "libx264",
    audioCodec: "aac",
    height: 480,
    fps: 24,
    crf: 28,
  };
}
