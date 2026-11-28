import type { JobFailureCode } from "@clipalchemy/contract";

/**
 * Maps yt-dlp's exit status + diagnostic output onto our failure categories. PURE.
 *
 * Matching is by representative message fragments, case-insensitive and
 * whitespace-tolerant, and ordered most-specific first. Anything unrecognised is
 * `unknown` (retryable): wrongly calling a transient failure terminal would stop the
 * chain and cost the user a result, while the reverse only costs one extra attempt.
 *
 * The returned `message` is a fixed, user-presentable string. Raw output (which can
 * contain URLs, file paths, cookie names and proxy credentials) is NEVER copied into it.
 */
export type YtDlpFailureCategory =
  | "blocked"
  | "login_required"
  | "unavailable"
  | "no_video"
  | "no_extractor"
  | "too_large"
  | "timeout"
  | "unknown";

export interface YtDlpFailure {
  category: YtDlpFailureCategory;
  code: JobFailureCode;
  /** Safe to show to the end user. */
  message: string;
  /** True → the chain must stop; false → fall through to the next source. */
  terminal: boolean;
  /** Operator hint for the logs: what might unblock this platform. Never user-facing. */
  hint?: "proxy" | "cookies";
}

export interface YtDlpFailureInput {
  exitCode: number | null;
  /** Combined stdout + stderr. */
  output: string;
  /** The process was killed for exceeding its time limit. */
  timedOut?: boolean;
}

const MESSAGES: Record<YtDlpFailureCategory, string> = {
  blocked:
    "The platform blocked our request for this video. This isn't a problem with your link; please try again later.",
  login_required:
    "This platform requires a login to view this video, so we couldn't fetch it. Please try again later.",
  unavailable:
    "This video is unavailable: it may be private, removed, or restricted by age or region. Check the link.",
  no_video: "We couldn't find a video at this link. Paste a link to a single video post.",
  no_extractor: "We couldn't fetch a video from this kind of link. Paste a direct link to a single video.",
  too_large: "This video is too large to analyze (limit 40MB). Try a shorter clip.",
  timeout: "Fetching this video took too long. Please try again.",
  unknown: "We couldn't download this video. Please try again in a moment.",
};

const CODES: Record<YtDlpFailureCategory, JobFailureCode> = {
  blocked: "platform_blocked",
  login_required: "platform_blocked",
  unavailable: "video_unavailable",
  no_video: "video_unavailable",
  no_extractor: "unsupported_platform",
  too_large: "video_too_large",
  timeout: "timeout",
  unknown: "download_failed",
};

const TERMINAL: ReadonlySet<YtDlpFailureCategory> = new Set(["unavailable", "no_video", "too_large"]);

/** Checked in order; the first matching category wins. */
const RULES: Array<[YtDlpFailureCategory, RegExp]> = [
  ["too_large", /larger than max-?filesize/],
  [
    "unavailable",
    new RegExp(
      [
        "private video",
        "this (?:video|post|account) is private",
        "video (?:is )?(?:unavailable|not available)",
        "(?:has been|was) (?:removed|deleted|taken down|terminated)",
        "owner deleted",
        "no longer available",
        "account associated with this video has been terminated",
        "not made this video available in your country",
        "not available in your (?:country|region)",
        "geo[- ]?restrict",
        "confirm your age",
        "age[- ]restricted",
        "members-only",
        "join this channel",
        "copyright",
      ].join("|"),
    ),
  ],
  ["no_video", /there is no video in this|no video (?:formats )?found|no video could be found/],
  ["no_extractor", /no suitable extractor|unsupported url/],
  [
    "blocked",
    /not a bot|http error 429|too many requests|http error 403|your ip address is blocked|captcha|rate[- ]?limited|try again later/,
  ],
  ["login_required", /log ?in required|login is required|logged-in|need to log ?in|requires? (?:a )?login|--cookies/],
  ["timeout", /timed out|timeout/],
];

export function parseYtDlpFailure(input: YtDlpFailureInput): YtDlpFailure {
  const text = input.output.replace(/\s+/g, " ").toLowerCase();

  let category: YtDlpFailureCategory = "unknown";
  if (input.timedOut) {
    category = "timeout";
  } else {
    for (const [candidate, pattern] of RULES) {
      if (pattern.test(text)) {
        category = candidate;
        break;
      }
    }
  }

  const failure: YtDlpFailure = {
    category,
    code: CODES[category],
    message: MESSAGES[category],
    terminal: TERMINAL.has(category),
  };
  if (category === "blocked") failure.hint = "proxy";
  if (category === "login_required") failure.hint = "cookies";
  return failure;
}
