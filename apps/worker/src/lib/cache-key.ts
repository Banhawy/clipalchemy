import { createHash } from "node:crypto";

/**
 * Stable cache key for an analysis: sha256 hex of `${url}:${prompt}`.
 * The same video under a different prompt is a different key (old semantics).
 *
 * The storage layer is responsible for the object path, historically
 * `analysis_cache/<key>.json` — this function returns only the hex digest.
 *
 * Note: the `:` separator is ambiguous (url `a:b` + prompt `c` collides with
 * url `a` + prompt `b:c`). Kept as-is to preserve the old key semantics; URLs
 * contain `:` only in the scheme/port so practical collision risk is negligible.
 */
export function analysisCacheKey(url: string, prompt: string): string {
  return createHash("sha256").update(`${url}:${prompt}`).digest("hex");
}
