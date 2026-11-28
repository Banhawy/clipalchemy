/**
 * yt-dlp argument construction. PURE: no I/O, no env, no spawning, so the safety
 * properties (no option injection, no generic extractor, size cap, opt-in cookies
 * and proxy) are unit-tested without running a download. See `ytdlp-source.ts` for the
 * thin process-spawning shell around this.
 *
 * Verified against yt-dlp 2026.10.26 (`--help`, `--list-extractors`).
 */

/**
 * Extractors the native downloader may use, as ANCHORED regexes (yt-dlp matches
 * `--use-extractors` entries as case-insensitive prefixes, so an unanchored `tiktok` would also
 * enable `tiktok:user`, and `youtube` would enable `youtube:tab`, i.e. channels and playlists).
 * The generic extractor is deliberately absent: it would fetch any host and follow any redirect.
 *
 * Trade-off: link shapes served only by the generic extractor today (`fb.watch`, Facebook
 * `/share/` links) are not supported natively. The chain falls through to the next source.
 */
export const SUPPORTED_EXTRACTORS: readonly string[] = [
  "^youtube$",
  "^YoutubeYtBe$",
  "^TikTok$",
  "^vm\\.tiktok$",
  "^Instagram$",
  "^facebook$",
  "^facebook:reel$",
  "^FacebookRedirectURL$",
];

/** Smallest widely compatible single file: mp4 up to 720p, else any single file up to 720p, else best single file. */
export const DEFAULT_FORMAT_SELECTOR = "b[ext=mp4][height<=720]/b[height<=720]/b";

/** Base name of the downloaded file; yt-dlp substitutes the real extension. */
export const OUTPUT_BASENAME = "video";

export interface YtDlpArgsInput {
  /** User-supplied URL. Already validated by platform detection, but still treated as hostile. */
  url: string;
  /** Existing directory the file is written into (the chain's per-attempt work dir). */
  outputDir: string;
  /** Hard size cap enforced by yt-dlp itself (bytes). */
  maxBytes: number;
  /** Netscape cookies file, mounted as a secret. Omitted when empty/undefined. */
  cookiesFile?: string | undefined;
  /** Proxy URL (may embed credentials). Omitted when empty/undefined. */
  proxy?: string | undefined;
  /** Socket timeout in seconds. Default 20. */
  socketTimeoutSec?: number;
}

/** The exact argv (excluding the binary) to spawn yt-dlp with. Run it WITHOUT a shell. */
export function buildYtDlpArgs(input: YtDlpArgsInput): string[] {
  if (input.outputDir.includes("%")) {
    // `%` would be interpreted as an output-template field by yt-dlp.
    throw new Error("outputDir must not contain '%'");
  }

  const args = [
    // Hermetic: no user/system config files, no plugins, no self-update.
    "--ignore-config",
    "--no-plugin-dirs",
    "--no-update",
    // One video only.
    "--no-playlist",
    "--max-downloads",
    "1",
    // Only the four supported platforms; never the generic extractor.
    "--use-extractors",
    SUPPORTED_EXTRACTORS.join(","),
    // YouTube extraction needs a JS runtime; only deno is enabled by default and the image has node.
    "--js-runtimes",
    "node",
    // Size cap enforced by the downloader, and a small format so fewer videos need compression.
    "--max-filesize",
    String(input.maxBytes),
    "-f",
    DEFAULT_FORMAT_SELECTOR,
    // Bounded, quiet, side-effect free.
    "--socket-timeout",
    String(input.socketTimeoutSec ?? 20),
    "--retries",
    "2",
    "--extractor-retries",
    "1",
    "--color",
    "never",
    "--no-progress",
    "--no-cache-dir",
    "--no-mtime",
    "--no-part",
    "--restrict-filenames",
    "-o",
    `${input.outputDir}/${OUTPUT_BASENAME}.%(ext)s`,
  ];

  if (input.cookiesFile) args.push("--cookies", input.cookiesFile);
  if (input.proxy) args.push("--proxy", input.proxy);

  // Everything after `--` is a positional URL, never a flag.
  args.push("--", input.url);
  return args;
}
