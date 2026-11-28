import { createHash } from "node:crypto";
import { analysisCacheKey } from "../lib";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

/**
 * The ONE place that decides Blob object paths. Both the write side and the
 * read side of every store operation must go through these builders — the old
 * processor wrote raw videos under one key and read them under another.
 *
 * - video / thumbnail are keyed by the *source URL* only (same clip, any prompt).
 * - the analysis cache is keyed by `analysisCacheKey(url, prompt)` so the same
 *   video under a different prompt is a different entry.
 */
export const blobKeys = {
  video: (sourceUrl: string) => `videos/${sha256(sourceUrl)}.mp4`,
  thumbnail: (sourceUrl: string) => `thumbnails/${sha256(sourceUrl)}.jpg`,
  analysisCache: (sourceUrl: string, prompt: string) =>
    `analysis_cache/${analysisCacheKey(sourceUrl, prompt)}.json`,
} as const;
