import { SOURCE_NAMES, type SourceName } from "./media/source";

/**
 * Video-acquisition settings, parsed from an env record. Pure (no I/O), so config tests and
 * the composition root share one implementation. Secrets (API keys, proxy credentials) are never
 * echoed into problem messages.
 */
export interface AcquisitionConfig {
  /**
   * Declared source order (`VIDEO_SOURCES`). Sources that aren't usable (no API key) are skipped
   * when the chain is built, see `orderSources`.
   */
  sourceOrder: SourceName[];
  /** Unset → Importly is not available as a source. */
  importlyApiKey: string | undefined;
  /** Unset → apihut is not available as a source. */
  apihutApiKey: string | undefined;
  /** yt-dlp binary (default `yt-dlp` on PATH). */
  ytdlpPath: string;
  /** Netscape cookies file, mounted as a secret. Off by default. */
  cookiesFile: string | undefined;
  /** Proxy URL for the downloader (may embed credentials). Off by default. */
  proxy: string | undefined;
  /** Longest a single acquisition attempt may take. */
  attemptTimeoutMs: number;
  /** Send plain public YouTube URLs straight to Gemini. Off by default (Gemini's URL input is in preview). */
  youtubeDirect: boolean;
  /** Run `yt-dlp --update` once at startup. Off by default (the image pins a version for reproducibility). */
  ytdlpUpdateOnStart: boolean;
}

export const DEFAULT_ATTEMPT_TIMEOUT_MS = 60_000;
const MIN_ATTEMPT_TIMEOUT_MS = 5_000;
const MAX_ATTEMPT_TIMEOUT_MS = 120_000;

type Env = Readonly<Record<string, string | undefined>>;

const nonEmpty = (value: string | undefined) => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
};

const TRUE = new Set(["1", "true", "yes", "on"]);
const FALSE = new Set(["0", "false", "no", "off"]);

/** The env var that makes each non-native source available. */
export const SOURCE_KEY_ENV: Partial<Record<SourceName, string>> = {
  importly: "IMPORTLY_API_KEY",
  apihut: "APIHUT_API_KEY",
};

/** Pure. Unset `VIDEO_SOURCES`: native first, then each fallback whose key is configured (Importly before apihut). */
export function defaultSourceOrder(keys: { importly: boolean; apihut: boolean }): SourceName[] {
  return ["native", ...(keys.importly ? (["importly"] as const) : []), ...(keys.apihut ? (["apihut"] as const) : [])];
}

const PROXY_PROTOCOLS = new Set(["http:", "https:", "socks4:", "socks4a:", "socks5:", "socks5h:"]);

/**
 * Parses acquisition settings, appending to the caller's `missing` / `invalid` lists
 * (so `loadConfig` can report every problem at once). Returns a usable config even when
 * problems were recorded; the caller decides to throw.
 */
export function collectAcquisitionConfig(env: Env, missing: string[], invalid: string[]): AcquisitionConfig {
  const importlyApiKey = nonEmpty(env.IMPORTLY_API_KEY);
  const apihutApiKey = nonEmpty(env.APIHUT_API_KEY);
  const hasKey: Record<SourceName, boolean> = {
    native: true, // the binary ships in the image: always usable
    importly: importlyApiKey !== undefined,
    apihut: apihutApiKey !== undefined,
  };

  let sourceOrder = defaultSourceOrder({ importly: hasKey.importly, apihut: hasKey.apihut });
  const rawOrder = nonEmpty(env.VIDEO_SOURCES);
  if (rawOrder !== undefined) {
    const names = rawOrder.split(",").map((n) => n.trim().toLowerCase());
    const known = names.every((n) => (SOURCE_NAMES as readonly string[]).includes(n));
    if (!known || new Set(names).size !== names.length) {
      invalid.push(`VIDEO_SOURCES must be a comma-separated list, in order, of distinct sources from: ${SOURCE_NAMES.join(", ")}`);
    } else {
      sourceOrder = names as SourceName[];
    }
  }
  // The chosen order must leave at least one usable source. Native is always usable; a list of
  // only key-gated sources needs at least one key, so name the keys that could fix it.
  if (!sourceOrder.some((name) => hasKey[name])) {
    for (const name of sourceOrder) {
      const keyName = SOURCE_KEY_ENV[name];
      if (keyName && !missing.includes(keyName)) missing.push(keyName);
    }
  }

  let attemptTimeoutMs = DEFAULT_ATTEMPT_TIMEOUT_MS;
  const rawTimeout = nonEmpty(env.SOURCE_TIMEOUT_MS);
  if (rawTimeout !== undefined) {
    const parsed = Number(rawTimeout);
    if (Number.isInteger(parsed) && parsed >= MIN_ATTEMPT_TIMEOUT_MS && parsed <= MAX_ATTEMPT_TIMEOUT_MS) {
      attemptTimeoutMs = parsed;
    } else {
      invalid.push(`SOURCE_TIMEOUT_MS must be an integer between ${MIN_ATTEMPT_TIMEOUT_MS} and ${MAX_ATTEMPT_TIMEOUT_MS}`);
    }
  }

  const bool = (name: string): boolean => {
    const raw = nonEmpty(env[name])?.toLowerCase();
    if (raw === undefined) return false;
    if (TRUE.has(raw)) return true;
    if (FALSE.has(raw)) return false;
    invalid.push(`${name} must be true or false`);
    return false;
  };

  let proxy: string | undefined;
  const rawProxy = nonEmpty(env.YTDLP_PROXY);
  if (rawProxy !== undefined) {
    try {
      if (!PROXY_PROTOCOLS.has(new URL(rawProxy).protocol)) throw new Error("protocol");
      proxy = rawProxy;
    } catch {
      // The value may embed credentials: say what is wrong, never what it was.
      invalid.push("YTDLP_PROXY must be an http(s) or socks proxy URL");
    }
  }

  return {
    sourceOrder,
    importlyApiKey,
    apihutApiKey,
    ytdlpPath: nonEmpty(env.YTDLP_PATH) ?? "yt-dlp",
    cookiesFile: nonEmpty(env.YTDLP_COOKIES_FILE),
    proxy,
    attemptTimeoutMs,
    youtubeDirect: bool("YOUTUBE_DIRECT"),
    ytdlpUpdateOnStart: bool("YTDLP_UPDATE_ON_START"),
  };
}
