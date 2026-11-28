/**
 * Client-side pre-validation of the submitted video URL, for instant feedback. The server
 * (`startAnalysis`) stays authoritative; messages here intentionally mirror its wording
 * (a test pins the unsupported-platform message to the server's).
 */
import { detectPlatform, type Platform } from "@clipalchemy/contract";

export const EMPTY_URL_MESSAGE = "Enter a video URL.";
export const INVALID_URL_MESSAGE = "Enter a valid video URL.";
export const UNSUPPORTED_PLATFORM_MESSAGE =
  "That link isn't supported. Paste a public Instagram, TikTok, YouTube or Facebook video URL.";

export type UrlCheck = { ok: true; platform: Platform } | { ok: false; message: string };

export function checkVideoUrl(raw: string): UrlCheck {
  const value = raw.trim();
  if (value === "") return { ok: false, message: EMPTY_URL_MESSAGE };
  try {
    new URL(value);
  } catch {
    return { ok: false, message: INVALID_URL_MESSAGE };
  }
  const platform = detectPlatform(value);
  if (!platform) return { ok: false, message: UNSUPPORTED_PLATFORM_MESSAGE };
  return { ok: true, platform };
}
