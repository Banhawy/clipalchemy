import { describe, expect, it } from "vitest";
import {
  buildImportlyRequest,
  classifyImportlyCode,
  createImportlySource,
  IMPORTLY_BASE_URL,
  parseImportlyStatus,
} from "./importly-source";
import { MediaError } from "./errors";
import { jsonResponse, listDir, streamResponse, useTmpDir } from "./test-utils";

const MB = 1024 * 1024;
const TIKTOK = "https://www.tiktok.com/@a/video/1";
const SIGNED = "https://files.importly.example/abc/video.mp4?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=sig";

describe("buildImportlyRequest", () => {
  const { url, init } = buildImportlyRequest(TIKTOK, "secret-key", 40 * MB, "480p");
  const body = JSON.parse(init.body as string);

  it("POSTs to /import with Bearer auth and a JSON body", () => {
    expect(url).toBe(`${IMPORTLY_BASE_URL}/import`);
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ Authorization: "Bearer secret-key", "Content-Type": "application/json" });
  });

  it("asks for a small, compatible video+audio file", () => {
    expect(body).toMatchObject({
      url: TIKTOK,
      includeVideo: true,
      includeAudio: true,
      videoQuality: "480p",
      compatibleCodecs: true,
    });
  });

  it("caps spend at the price of the size limit ($0.002/MB), never below the $0.01 minimum", () => {
    expect(body.maxCostDollars).toBeCloseTo(0.08);
    expect(JSON.parse(buildImportlyRequest(TIKTOK, "k", 1 * MB, "480p").init.body as string).maxCostDollars).toBe(0.01);
  });

  it("never puts the key in the body or URL", () => {
    expect(init.body).not.toContain("secret-key");
    expect(url).not.toContain("secret-key");
  });
});

describe("parseImportlyStatus", () => {
  it("treats queued/running as still pending", () => {
    for (const status of ["queued", "running"]) {
      expect(parseImportlyStatus({ success: true, data: { jobId: "j", status } })).toEqual({ state: "pending" });
    }
  });

  it("reads the media URL and size from data.result on completion", () => {
    expect(
      parseImportlyStatus({
        success: true,
        data: { jobId: "j", status: "completed", result: { mediaUrl: SIGNED, fileSizeBytes: 5 * MB, videoCodec: "h264" } },
      }),
    ).toEqual({ state: "completed", mediaUrl: SIGNED, fileSizeBytes: 5 * MB });
  });

  it("reads the failure code from a failed job (HTTP 200, success still true)", () => {
    expect(
      parseImportlyStatus({ success: true, data: { jobId: "j", status: "failed", code: "VIDEO_PRIVATE", message: "x" } }),
    ).toEqual({ state: "failed", code: "VIDEO_PRIVATE" });
    expect(parseImportlyStatus({ success: true, data: { jobId: "j", status: "failed" } })).toEqual({
      state: "failed",
      code: undefined,
    });
  });

  it("returns null for anything malformed, including a completed job with no usable URL", () => {
    for (const bad of [
      null,
      "x",
      {},
      { data: {} },
      { data: { status: "weird" } },
      { data: { status: "completed" } },
      { data: { status: "completed", result: {} } },
      { data: { status: "completed", result: { mediaUrl: "ftp://x/y" } } },
      { data: { status: "completed", result: { mediaUrl: "not a url" } } },
    ]) {
      expect(parseImportlyStatus(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe("classifyImportlyCode", () => {
  const cls = (code?: string) => classifyImportlyCode(code);

  it("retries elsewhere when the source was throttled or login-walled", () => {
    for (const code of ["SOURCE_THROTTLED", "AUTH_REQUIRED"]) {
      expect(cls(code)).toMatchObject({ code: "platform_blocked", terminal: false });
    }
  });

  it("stops on private, removed, age-restricted and geo-blocked videos", () => {
    for (const code of ["VIDEO_PRIVATE", "VIDEO_UNAVAILABLE", "AGE_RESTRICTED", "GEO_BLOCKED"]) {
      expect(cls(code)).toMatchObject({ code: "video_unavailable", terminal: true });
    }
  });

  it("stops on playlists, live streams and invalid URLs", () => {
    for (const code of ["PLAYLIST_NOT_SUPPORTED", "LIVE_NOT_SUPPORTED", "INVALID_URL"]) {
      expect(cls(code)).toMatchObject({ code: "unsupported_platform", terminal: true });
    }
  });

  it("stops when the video is over the size/cost cap", () => {
    for (const code of ["FILE_TOO_LARGE", "MAX_COST_EXCEEDED"]) {
      expect(cls(code)).toMatchObject({ code: "video_too_large", terminal: true });
    }
  });

  it("treats operator problems (balance, auth, rate limit) and unknowns as retryable download failures", () => {
    for (const code of ["INSUFFICIENT_BALANCE", "UNAUTHORIZED", "RATE_LIMITED", "INTERNAL_ERROR", "SOMETHING_NEW", undefined]) {
      expect(cls(code), String(code)).toMatchObject({ code: "download_failed", terminal: false });
    }
  });

  it("always yields a distinct-enough, user-safe message (no codes, URLs or keys)", () => {
    for (const code of ["SOURCE_THROTTLED", "VIDEO_PRIVATE", "INVALID_URL", "FILE_TOO_LARGE", "INTERNAL_ERROR"]) {
      const { message } = cls(code);
      expect(message.length).toBeGreaterThan(10);
      expect(message).not.toMatch(/[A-Z_]{6,}/); // vendor ALL_CAPS codes
      expect(message).not.toMatch(/https?:|key|bearer/i);
    }
  });
});

describe("createImportlySource", () => {
  const tmp = useTmpDir();

  /** Fake clock: sleeping advances it, so polling is instant but deadline logic is real. */
  function harness(opts: {
    post?: Response | Error;
    statuses?: Array<Response | Error>;
    download?: () => Response;
    pollIntervalMs?: number;
  }) {
    const clock = { t: 0 };
    const calls: Array<{ method: string; url: string; headers?: RequestInit["headers"] }> = [];
    const statuses = [...(opts.statuses ?? [])];
    const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ method, url, headers: init?.headers });
      if (url === `${IMPORTLY_BASE_URL}/import`) {
        const r = opts.post ?? jsonResponse({ success: true, data: { jobId: "job-1", status: "queued" } });
        if (r instanceof Error) throw r;
        return r;
      }
      if (url.startsWith(`${IMPORTLY_BASE_URL}/import/status`)) {
        const next = statuses.length > 1 ? statuses.shift()! : statuses[0]!;
        if (next instanceof Error) throw next;
        return next.clone();
      }
      return (opts.download ?? (() => streamResponse(2 * MB, { chunkSize: 64 * 1024, headers: { "content-type": "video/mp4" } })))();
    }) as typeof fetch;
    const source = createImportlySource({
      fetch: fetchFn,
      apiKey: "secret-key",
      now: () => clock.t,
      sleep: async (ms) => {
        clock.t += ms;
      },
      pollIntervalMs: opts.pollIntervalMs ?? 2_000,
    });
    return { source, calls, clock };
  }

  const pending = () => jsonResponse({ success: true, data: { jobId: "job-1", status: "running" } });
  const done = (extra: Record<string, unknown> = {}) =>
    jsonResponse({
      success: true,
      data: { jobId: "job-1", status: "completed", result: { mediaUrl: SIGNED, fileSizeBytes: 2 * MB, videoCodec: "h264", ...extra } },
    });
  const failed = (code: string) => jsonResponse({ success: true, data: { jobId: "job-1", status: "failed", code, message: "raw vendor text" } });
  const limits = (over: Partial<{ maxBytes: number; timeoutMs: number }> = {}) => ({
    maxBytes: 40 * MB,
    timeoutMs: 60_000,
    workDir: tmp.dir,
    ...over,
  });

  it("submits, polls until complete, downloads, and returns the file", async () => {
    const h = harness({ statuses: [pending(), pending(), done()] });
    const out = await h.source.acquire(TIKTOK, "tiktok", limits());
    expect(out).toMatchObject({ sizeBytes: 2 * MB, contentType: "video/mp4" });
    expect(out.filePath.startsWith(tmp.dir)).toBe(true);
    expect(h.source.name).toBe("importly");
    const statusCalls = h.calls.filter((c) => c.url.includes("/import/status"));
    expect(statusCalls).toHaveLength(3);
    expect(statusCalls[0]!.url).toContain("id=job-1");
    expect(statusCalls[0]!.headers).toMatchObject({ Authorization: "Bearer secret-key" });
    // The signed URL is fetched without our API key.
    const download = h.calls.at(-1)!;
    expect(download.url).toBe(SIGNED);
    expect(JSON.stringify(download.headers ?? {})).not.toContain("secret-key");
  });

  it("maps a failed job through the classifier (terminal vs fall-through)", async () => {
    const priv = await harness({ statuses: [failed("VIDEO_PRIVATE")] }).source.acquire(TIKTOK, "tiktok", limits()).catch((e) => e);
    expect(priv).toBeInstanceOf(MediaError);
    expect(priv).toMatchObject({ code: "video_unavailable", terminal: true });

    const throttled = await harness({ statuses: [failed("SOURCE_THROTTLED")] }).source.acquire(TIKTOK, "tiktok", limits()).catch((e) => e);
    expect(throttled).toMatchObject({ code: "platform_blocked", terminal: false });
    expect(throttled.message).not.toContain("raw vendor text");
  });

  it("maps POST failures: 401/402/429/5xx fall through, 400 INVALID_URL stops", async () => {
    const run = (post: Response | Error) => harness({ post }).source.acquire(TIKTOK, "tiktok", limits()).catch((e) => e);
    for (const [status, code] of [[401, "UNAUTHORIZED"], [402, "INSUFFICIENT_BALANCE"], [429, "RATE_LIMITED"], [500, "INTERNAL_ERROR"]] as const) {
      const err = await run(jsonResponse({ success: false, error: "x", code }, status));
      expect(err, String(status)).toMatchObject({ code: "download_failed", terminal: false });
    }
    expect(await run(jsonResponse({ success: false, error: "bad", code: "INVALID_URL" }, 400))).toMatchObject({
      code: "unsupported_platform",
      terminal: true,
    });
    expect(await run(new Error("network down"))).toMatchObject({ code: "download_failed" });
    expect(await run(new Response("<html>gateway</html>", { status: 502 }))).toMatchObject({ code: "download_failed" });
  });

  it("fails over (download_failed) when the accepted response has no job id", async () => {
    const err = await harness({ post: jsonResponse({ success: true, data: {} }) }).source.acquire(TIKTOK, "tiktok", limits()).catch((e) => e);
    expect(err).toMatchObject({ code: "download_failed" });
  });

  it("times out (retryable) when the job never finishes within the attempt time", async () => {
    const h = harness({ statuses: [pending()] });
    const err = await h.source.acquire(TIKTOK, "tiktok", limits({ timeoutMs: 20_000 })).catch((e) => e);
    expect(err).toMatchObject({ code: "timeout", terminal: false });
    expect(h.clock.t).toBeLessThanOrEqual(20_000);
  });

  it("keeps polling through a few transient status errors, but gives up after repeated ones", async () => {
    const ok = harness({ statuses: [new Error("blip"), jsonResponse({}, 500), done()] });
    await expect(ok.source.acquire(TIKTOK, "tiktok", limits())).resolves.toBeDefined();

    const bad = harness({ statuses: [new Error("down")] });
    const err = await bad.source.acquire(TIKTOK, "tiktok", limits()).catch((e) => e);
    expect(err).toMatchObject({ code: "download_failed" });
  });

  it("gives up when the job is unknown (404) or the status body is malformed", async () => {
    expect(await harness({ statuses: [jsonResponse({ success: false, code: "NOT_FOUND" }, 404)] }).source.acquire(TIKTOK, "tiktok", limits()).catch((e) => e)).toMatchObject({ code: "download_failed" });
    expect(await harness({ statuses: [jsonResponse({ nope: true })] }).source.acquire(TIKTOK, "tiktok", limits()).catch((e) => e)).toMatchObject({ code: "download_failed" });
  });

  it("refuses an over-cap file before downloading it", async () => {
    const h = harness({ statuses: [done({ fileSizeBytes: 50 * MB })] });
    const err = await h.source.acquire(TIKTOK, "tiktok", limits()).catch((e) => e);
    expect(err).toMatchObject({ code: "video_too_large", terminal: true });
    expect(h.calls.some((c) => c.url === SIGNED)).toBe(false);
  });

  it("enforces the cap on the streamed bytes too, and leaves no file behind", async () => {
    const h = harness({
      statuses: [done({ fileSizeBytes: undefined })],
      download: () => streamResponse(3 * MB, { chunkSize: 64 * 1024 }),
    });
    const err = await h.source.acquire(TIKTOK, "tiktok", limits({ maxBytes: 1 * MB })).catch((e) => e);
    expect(err).toMatchObject({ code: "video_too_large" });
    expect(await listDir(tmp.dir)).toEqual([]);
  });

  it("refuses a signed URL that points at a private address (SSRF guard stays on vendor URLs)", async () => {
    const h = harness({
      statuses: [jsonResponse({ success: true, data: { status: "completed", result: { mediaUrl: "http://169.254.169.254/latest/meta-data" } } })],
    });
    const err = await h.source.acquire(TIKTOK, "tiktok", limits()).catch((e) => e);
    expect(err).toMatchObject({ code: "download_failed" });
    expect(h.calls.some((c) => c.url.includes("169.254"))).toBe(false);
  });

  it("never leaks the API key, vendor messages or signed URLs into error messages or causes", async () => {
    const errors = [
      await harness({ statuses: [failed("INTERNAL_ERROR")] }).source.acquire(TIKTOK, "tiktok", limits()).catch((e) => e),
      await harness({ post: jsonResponse({ error: "Invalid API key secret-key", code: "UNAUTHORIZED" }, 401) }).source.acquire(TIKTOK, "tiktok", limits()).catch((e) => e),
      await harness({ post: new Error("connect ECONNREFUSED with Bearer secret-key") }).source.acquire(TIKTOK, "tiktok", limits()).catch((e) => e),
    ];
    for (const err of errors) {
      for (const text of [err.message, String(err.cause ?? "")]) {
        expect(text).not.toMatch(/secret-key|raw vendor text|X-Amz|ECONNREFUSED/);
      }
    }
  });
});
