import { writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MediaError } from "./errors";
import { createNativeSource, getYtDlpVersion, type RunYtDlp } from "./ytdlp-source";
import { useTmpDir } from "./test-utils";

const URL_ = "https://www.tiktok.com/@a/video/1";

describe("createNativeSource", () => {
  const tmp = useTmpDir();
  const limits = (over: Partial<{ maxBytes: number; timeoutMs: number }> = {}) => ({
    maxBytes: 40 * 1024 * 1024,
    timeoutMs: 30_000,
    workDir: tmp.dir,
    ...over,
  });

  /** Fake yt-dlp: optionally leaves a file in the work dir, then reports the given exit/output. */
  const fakeRun = (opts: { file?: [string, number]; exitCode?: number | null; output?: string; timedOut?: boolean }) => {
    const calls: Array<{ binary: string; args: string[]; timeoutMs: number }> = [];
    const run: RunYtDlp = async (binary, args, o) => {
      calls.push({ binary, args, timeoutMs: o.timeoutMs });
      if (args.includes("--version")) return { exitCode: 0, output: "2026.10.26\n", timedOut: false };
      if (opts.file) await writeFile(path.join(tmp.dir, opts.file[0]), Buffer.alloc(opts.file[1], 1));
      return { exitCode: opts.exitCode ?? 0, output: opts.output ?? "", timedOut: opts.timedOut ?? false };
    };
    return { run, calls };
  };

  it("returns the downloaded file with its content type and the downloader version", async () => {
    const { run, calls } = fakeRun({ file: ["video.mp4", 2048] });
    const out = await createNativeSource({ run, binary: "/opt/yt-dlp" }).acquire(URL_, "tiktok", limits());
    expect(out).toMatchObject({
      filePath: path.join(tmp.dir, "video.mp4"),
      sizeBytes: 2048,
      contentType: "video/mp4",
      downloaderVersion: "2026.10.26",
    });
    const download = calls.find((c) => !c.args.includes("--version"))!;
    expect(download.binary).toBe("/opt/yt-dlp");
    expect(download.args.at(-1)).toBe(URL_);
    expect(download.timeoutMs).toBe(30_000);
  });

  it("infers the content type from the extension yt-dlp chose", async () => {
    const { run } = fakeRun({ file: ["video.webm", 10] });
    const out = await createNativeSource({ run }).acquire(URL_, "youtube", limits());
    expect(out.contentType).toBe("video/webm");
  });

  it("treats exit code 101 (--max-downloads reached) with a file as success", async () => {
    const { run } = fakeRun({ file: ["video.mp4", 10], exitCode: 101 });
    await expect(createNativeSource({ run }).acquire(URL_, "tiktok", limits())).resolves.toBeDefined();
  });

  it("does not mistake a partial file from a failed download for a success", async () => {
    const { run } = fakeRun({ file: ["video.mp4", 10], exitCode: 1, output: "ERROR: [TikTok] 1: HTTP Error 429: Too Many Requests" });
    const err = await createNativeSource({ run }).acquire(URL_, "tiktok", limits()).catch((e) => e);
    expect(err).toBeInstanceOf(MediaError);
    expect(err.code).toBe("platform_blocked");
    expect(err.terminal).toBe(false);
  });

  it("ignores .part leftovers", async () => {
    const { run } = fakeRun({ file: ["video.mp4.part", 10], exitCode: 0, output: "" });
    await expect(createNativeSource({ run }).acquire(URL_, "tiktok", limits())).rejects.toMatchObject({ code: "download_failed" });
  });

  it("classifies a yt-dlp size-cap skip (exit 0, no file) as too large and terminal", async () => {
    const { run } = fakeRun({ exitCode: 0, output: "[download] File is larger than max-filesize (52428800 bytes > 41943040 bytes). Aborting." });
    const err = await createNativeSource({ run }).acquire(URL_, "tiktok", limits()).catch((e) => e);
    expect(err.code).toBe("video_too_large");
    expect(err.terminal).toBe(true);
  });

  it("enforces the cap on the finished file too", async () => {
    const { run } = fakeRun({ file: ["video.mp4", 100] });
    await expect(createNativeSource({ run }).acquire(URL_, "tiktok", limits({ maxBytes: 50 }))).rejects.toMatchObject({
      code: "video_too_large",
    });
  });

  it("maps a private video to a terminal video_unavailable", async () => {
    const { run } = fakeRun({ exitCode: 1, output: "ERROR: [youtube] abc: Private video. Sign in if you've been granted access" });
    const err = await createNativeSource({ run }).acquire(URL_, "youtube", limits()).catch((e) => e);
    expect(err).toMatchObject({ code: "video_unavailable", terminal: true });
  });

  it("maps a killed process to a retryable timeout", async () => {
    const { run } = fakeRun({ exitCode: null, timedOut: true, file: ["video.mp4", 10] });
    const err = await createNativeSource({ run }).acquire(URL_, "tiktok", limits()).catch((e) => e);
    expect(err).toMatchObject({ code: "timeout", terminal: false });
  });

  it("turns 'cannot spawn' into a retryable download_failed without leaking the path", async () => {
    const run: RunYtDlp = async () => {
      throw Object.assign(new Error("spawn /secret/bin/yt-dlp ENOENT"), { code: "ENOENT" });
    };
    const err = await createNativeSource({ run, binary: "/secret/bin/yt-dlp" }).acquire(URL_, "tiktok", limits()).catch((e) => e);
    expect(err).toMatchObject({ code: "download_failed" });
    expect(err.message).not.toContain("/secret");
    expect(String(err.cause)).not.toContain("/secret");
  });

  it("never puts raw yt-dlp output (URLs, cookies, proxy credentials) into the error or its cause", async () => {
    const { run } = fakeRun({ exitCode: 1, output: "ERROR: boom http://user:hunter2@proxy:8080 /run/secrets/cookies.txt sessionid=SECRET" });
    const err = await createNativeSource({ run }).acquire(URL_, "tiktok", limits()).catch((e) => e);
    for (const text of [err.message, String(err.cause)]) expect(text).not.toMatch(/hunter2|cookies\.txt|SECRET/);
  });

  it("passes cookies and proxy through to the arguments only when configured", async () => {
    const withCfg = fakeRun({ file: ["video.mp4", 10] });
    await createNativeSource({ run: withCfg.run, cookiesFile: "/run/secrets/c.txt", proxy: "http://p:1" }).acquire(URL_, "tiktok", limits());
    const args = withCfg.calls.find((c) => !c.args.includes("--version"))!.args;
    expect(args).toContain("--cookies");
    expect(args).toContain("--proxy");
  });

  it("looks the version up once", async () => {
    const { run, calls } = fakeRun({ file: ["video.mp4", 10] });
    const source = createNativeSource({ run });
    await source.acquire(URL_, "tiktok", limits());
    await source.version();
    expect(calls.filter((c) => c.args.includes("--version"))).toHaveLength(1);
  });
});

describe("getYtDlpVersion", () => {
  it("returns a date-style version, and undefined for a missing or odd binary", async () => {
    expect(await getYtDlpVersion("y", async () => ({ exitCode: 0, output: "2026.10.26\n", timedOut: false }))).toBe("2026.10.26");
    expect(await getYtDlpVersion("y", async () => ({ exitCode: 0, output: "hello", timedOut: false }))).toBeUndefined();
    expect(await getYtDlpVersion("y", async () => ({ exitCode: 1, output: "2026.10.26", timedOut: false }))).toBeUndefined();
    expect(await getYtDlpVersion("y", async () => { throw new Error("ENOENT"); })).toBeUndefined();
  });
});
