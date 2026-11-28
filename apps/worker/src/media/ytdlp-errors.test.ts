import { describe, expect, it } from "vitest";
import { parseYtDlpFailure, type YtDlpFailureCategory } from "./ytdlp-errors";

const cases: Array<{ category: YtDlpFailureCategory; code: string; samples: string[] }> = [
  {
    category: "blocked",
    code: "platform_blocked",
    samples: [
      "ERROR: [youtube] dQw4w9WgXcQ: Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication.",
      "ERROR: [youtube] abc: Sign in to confirm you're not a bot",
      "ERROR: unable to download video data: HTTP Error 429: Too Many Requests",
      "ERROR: [TikTok] 123: Unable to download webpage: HTTP Error 403: Forbidden",
      "ERROR: [TikTok] 123: Your IP address is blocked from accessing this post",
      "ERROR: [Instagram] abc: This content isn't available, try again later",
      "ERROR: [youtube] abc: This request has been blocked by a captcha challenge",
    ],
  },
  {
    category: "login_required",
    code: "platform_blocked",
    samples: [
      "ERROR: [Instagram] CabcDEF: Instagram sent an empty media response. Check if this post is accessible in your browser without being logged-in. If it is not, then use --cookies-from-browser",
      "ERROR: [facebook] 123: Cannot parse data; you may need to log in",
      "ERROR: [Instagram] abc: Requested content is not available, rate-limit reached or login required",
      "ERROR: [facebook] 1: login required to view this video",
    ],
  },
  {
    category: "unavailable",
    code: "video_unavailable",
    samples: [
      "ERROR: [youtube] abc: Private video. Sign in if you've been granted access to this video",
      "ERROR: [youtube] abc: Video unavailable",
      "ERROR: [youtube] abc: This video has been removed by the uploader",
      "ERROR: [youtube] abc: Video unavailable. This video is no longer available because the YouTube account associated with this video has been terminated.",
      "ERROR: [youtube] abc: The uploader has not made this video available in your country",
      "ERROR: [youtube] abc: Sign in to confirm your age. This video may be inappropriate for some users.",
      "ERROR: [TikTok] 1: Video not available, status code 10204",
      "ERROR: [TikTok] 1: This video is private",
      "ERROR: [facebook] 1: Video unavailable. This content isn't available right now because the owner deleted it",
      "ERROR: [youtube] abc: Join this channel to get access to members-only content like this video",
    ],
  },
  {
    category: "no_video",
    code: "video_unavailable",
    samples: [
      "ERROR: [Instagram] abc: There is no video in this post",
      "ERROR: [facebook] 1: No video formats found!",
      "ERROR: [TikTok] 1: No video found in this post",
    ],
  },
  {
    category: "no_extractor",
    code: "unsupported_platform",
    samples: [
      "ERROR: No suitable extractor found for URL https://fb.watch/abcdEFG/",
      "ERROR: Unsupported URL: https://www.facebook.com/share/v/1AbCdEf/",
    ],
  },
  {
    category: "too_large",
    code: "video_too_large",
    samples: [
      "[download] File is larger than max-filesize (52428800 bytes > 41943040 bytes). Aborting.",
      "File is larger than max-filesize",
    ],
  },
  {
    category: "timeout",
    code: "timeout",
    samples: [
      "ERROR: [youtube] abc: Unable to download webpage: The read operation timed out",
      "ERROR: unable to download video data: Connection timed out",
      "ERROR: [TikTok] 1: Read timed out. (read timeout=20.0)",
    ],
  },
];

describe("parseYtDlpFailure", () => {
  for (const { category, code, samples } of cases) {
    describe(category, () => {
      for (const sample of samples) {
        it(sample.slice(0, 70), () => {
          const parsed = parseYtDlpFailure({ exitCode: 1, output: sample });
          expect(parsed.category).toBe(category);
          expect(parsed.code).toBe(code);
        });
      }
    });
  }

  it("classifies a killed (timed out) process as timeout whatever it printed", () => {
    const parsed = parseYtDlpFailure({ exitCode: null, output: "[download] 12%", timedOut: true });
    expect(parsed.category).toBe("timeout");
    expect(parsed.code).toBe("timeout");
  });

  it("is tolerant of case and extra whitespace", () => {
    expect(parseYtDlpFailure({ exitCode: 1, output: "ERROR: [youtube] x:   PRIVATE   VIDEO" }).category).toBe(
      "unavailable",
    );
  });

  it("prefers the specific signal when a message carries two (private beats 'sign in')", () => {
    const parsed = parseYtDlpFailure({
      exitCode: 1,
      output: "ERROR: [youtube] abc: Private video. Sign in if you've been granted access to this video",
    });
    expect(parsed.category).toBe("unavailable");
  });

  it("defaults unrecognised output to the retryable unknown category (download_failed)", () => {
    const parsed = parseYtDlpFailure({ exitCode: 1, output: "ERROR: something nobody has seen before" });
    expect(parsed.category).toBe("unknown");
    expect(parsed.code).toBe("download_failed");
  });

  it("does not treat 'requested format is not available' as terminal (often a blocked client, not a missing video)", () => {
    const parsed = parseYtDlpFailure({
      exitCode: 1,
      output: "ERROR: [youtube] abc: Requested format is not available. Use --list-formats for a list of available formats",
    });
    expect(parsed.category).toBe("unknown");
    expect(parsed.terminal).toBe(false);
  });

  it("treats empty output as unknown, not as success", () => {
    expect(parseYtDlpFailure({ exitCode: 1, output: "" }).category).toBe("unknown");
  });

  it("flags only blocked/login failures as worth a proxy or cookies hint", () => {
    expect(parseYtDlpFailure({ exitCode: 1, output: "HTTP Error 429" }).hint).toBe("proxy");
    expect(parseYtDlpFailure({ exitCode: 1, output: "login required" }).hint).toBe("cookies");
    expect(parseYtDlpFailure({ exitCode: 1, output: "Private video" }).hint).toBeUndefined();
  });

  it("marks which categories end the chain and which fall through to the next source", () => {
    const terminal = (output: string) => parseYtDlpFailure({ exitCode: 1, output }).terminal;
    expect(terminal("Private video")).toBe(true);
    expect(terminal("There is no video in this post")).toBe(true);
    expect(terminal("File is larger than max-filesize")).toBe(true);
    expect(terminal("HTTP Error 429")).toBe(false);
    expect(terminal("login required")).toBe(false);
    expect(terminal("The read operation timed out")).toBe(false);
    // Another source may support link shapes yt-dlp's allowlist doesn't (fb.watch, /share/ links).
    expect(terminal("No suitable extractor found for URL https://fb.watch/x/")).toBe(false);
    expect(terminal("totally unknown")).toBe(false);
  });

  it("never leaks raw diagnostic text, paths, URLs or secrets into the user-facing message", () => {
    const secrets = [
      "/home/node/.config/yt-dlp/cookies.txt",
      "sessionid=abcSECRET123",
      "http://user:hunter2@proxy.internal:8080",
      "https://www.tiktok.com/@someone/video/7123456789",
      "Traceback (most recent call last)",
    ];
    for (const secret of secrets) {
      for (const prefix of ["ERROR: weird failure ", "HTTP Error 429 ", "Private video ", "login required ", "No suitable extractor found for URL "]) {
        const parsed = parseYtDlpFailure({ exitCode: 1, output: `${prefix}${secret}` });
        expect(parsed.message).not.toContain(secret);
        expect(parsed.message).not.toMatch(/\/home|cookie|sessionid|hunter2|https?:\/\/|Traceback|ERROR/i);
        expect(parsed.message.length).toBeGreaterThan(10);
      }
    }
  });

  it("gives a distinct, user-presentable message per category", () => {
    const messages = new Set(
      cases.map(({ samples }) => parseYtDlpFailure({ exitCode: 1, output: samples[0]! }).message),
    );
    expect(messages.size).toBeGreaterThanOrEqual(6);
  });
});
