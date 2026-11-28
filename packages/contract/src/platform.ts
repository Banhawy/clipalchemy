import type { Platform } from "./status";

/** Registrable domains per platform. Subdomains (www., m., vm., ...) match too. */
const PLATFORM_DOMAINS: Record<Platform, readonly string[]> = {
  instagram: ["instagram.com"],
  facebook: ["facebook.com", "fb.watch"],
  youtube: ["youtube.com", "youtu.be"],
  tiktok: ["tiktok.com"],
};

/**
 * Detect the social platform from a video URL by matching the parsed hostname
 * (exact domain or a true subdomain of it). Never matches on the rest of the
 * string, so `https://evil.com/?u=instagram.com` and
 * `https://instagram.com.evil.com/` return null. Never throws.
 */
export function detectPlatform(url: string): Platform | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;

  // Normalise case and a trailing root dot (`instagram.com.`).
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");

  for (const platform of Object.keys(PLATFORM_DOMAINS) as Platform[]) {
    for (const domain of PLATFORM_DOMAINS[platform]) {
      if (host === domain || host.endsWith(`.${domain}`)) return platform;
    }
  }
  return null;
}
