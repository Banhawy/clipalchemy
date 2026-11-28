import type { JobFailureCode } from "@clipalchemy/contract";
import type { Platform } from "./platform";

/**
 * YouTube-direct planning. PURE.
 *
 * For a plain single-video YouTube URL the worker can skip download + compression and hand
 * the URL to Gemini. This module only DECIDES that; the pipeline owns the call and the fallback.
 */
export interface YoutubeDirectPlan {
  kind: "youtube-direct";
  /** Canonical `watch?v=` URL: the only thing ever sent to Gemini (tracking params, timestamps and list context dropped). */
  url: string;
  videoId: string;
  /** Public thumbnail, so no download is needed for one. `hqdefault` exists for every video. */
  thumbnailUrl: string;
}

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const WATCH_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com"]);

function videoIdOf(parsed: URL): string | null {
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  const segments = parsed.pathname.split("/").filter((_, i) => i > 0); // drop the leading ""
  // Tolerate one trailing slash, but not extra path segments.
  if (segments.at(-1) === "") segments.pop();

  if (host === "youtu.be") {
    return segments.length === 1 && VIDEO_ID.test(segments[0]!) ? segments[0]! : null;
  }
  if (!WATCH_HOSTS.has(host)) return null;

  if (segments.length === 1 && segments[0] === "watch") {
    const ids = parsed.searchParams.getAll("v");
    return ids.length === 1 && VIDEO_ID.test(ids[0]!) ? ids[0]! : null;
  }
  if (segments.length === 2 && segments[0] === "shorts") {
    return VIDEO_ID.test(segments[1]!) ? segments[1]! : null;
  }
  return null;
}

/** A plan only for a plainly single YouTube video URL, and only when the feature is enabled. Never throws. */
export function planYoutubeDirect(
  url: string,
  options: { platform: Platform | null; enabled: boolean },
): YoutubeDirectPlan | null {
  if (!options.enabled || options.platform !== "youtube") return null;

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (parsed.username || parsed.password || parsed.port) return null;

  const videoId = videoIdOf(parsed);
  if (!videoId) return null;
  return {
    kind: "youtube-direct",
    url: `https://www.youtube.com/watch?v=${videoId}`,
    videoId,
    thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
  };
}

/**
 * Pure. Gemini rejecting a URL (private, too long, region-locked, unsupported, quota, bad
 * structured output) must never fail the job by itself: fall back to the normal download chain.
 * The one exception is a timeout: the model call already consumed its share of the job budget.
 */
export function shouldFallBackFromDirect(error: unknown): boolean {
  const code = (error as { code?: JobFailureCode } | null | undefined)?.code;
  return code !== "timeout";
}
