import { writeFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import type { RunCommand } from "./compress";
import { MediaError } from "./errors";
import { prepareVideo } from "./prepare";
import type { VideoSource } from "./source";
import { jsonResponse, listDir, noSleep, scriptedFetch, streamResponse, useTmpDir } from "./test-utils";

const IG = "https://www.instagram.com/reel/abc/";
const DIRECT = "https://cdn.example.com/v.mp4";
const scrapeOk = () => jsonResponse({ data: [{ url: DIRECT }] });

/** fetch that answers apihut with `scrapeOk` and the CDN with a streamed body. */
function routedFetch(download: () => Response) {
  const calls: string[] = [];
  const fn = (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    return url.startsWith("https://apihut.in") ? scrapeOk() : download();
  }) as typeof fetch & { calls: string[] };
  fn.calls = calls;
  return fn;
}

function fakeRun(outputBytes: number) {
  const calls: string[] = [];
  const run: RunCommand = async (cmd, args) => {
    calls.push(cmd);
    if (cmd === "ffprobe") return { stdout: "20\n", stderr: "" };
    await writeFile(args[args.length - 1]!, Buffer.alloc(outputBytes));
    return { stdout: "", stderr: "" };
  };
  return { run, calls };
}

const MB = 1024 * 1024;

describe("prepareVideo", () => {
  const tmp = useTmpDir();
  const base = () => ({ apiKey: "k", sleep: noSleep, tmpDir: tmp.dir });

  it("short-circuits unsupported platforms before any network call", async () => {
    const fetch = scriptedFetch([scrapeOk()]);
    const err = await prepareVideo("https://example.com/video", { ...base(), fetch }).catch((e) => e);
    expect(err).toBeInstanceOf(MediaError);
    expect(err.code).toBe("unsupported_platform");
    expect(fetch.calls).toHaveLength(0);
  });

  it("passes an under-limit video through untouched", async () => {
    const fetch = routedFetch(() => streamResponse(2 * MB, { chunkSize: 64 * 1024, headers: { "content-type": "video/mp4" } }));
    const { run, calls } = fakeRun(1);
    const out = await prepareVideo(IG, { ...base(), fetch, run });
    expect(out).toMatchObject({
      mimeType: "video/mp4",
      sizeBytes: 2 * MB,
      originalSizeBytes: 2 * MB,
      wasCompressed: false,
      platform: "instagram",
    });
    expect(calls).toEqual([]); // ffmpeg/ffprobe never ran
    expect(await listDir(tmp.dir)).toHaveLength(1);
    await out.cleanup();
    expect(await listDir(tmp.dir)).toEqual([]);
  });

  it("compresses an over-limit video and cleanup removes both temp files", async () => {
    const fetch = routedFetch(() => streamResponse(30 * MB, { chunkSize: MB, headers: { "content-type": "video/quicktime" } }));
    const { run, calls } = fakeRun(8 * MB);
    const out = await prepareVideo(IG, { ...base(), fetch, run });
    expect(out).toMatchObject({
      mimeType: "video/mp4",
      sizeBytes: 8 * MB,
      originalSizeBytes: 30 * MB,
      wasCompressed: true,
      platform: "instagram",
    });
    expect(calls).toEqual(["ffprobe", "ffmpeg"]);
    expect(await listDir(tmp.dir)).toHaveLength(2);
    await out.cleanup();
    expect(await listDir(tmp.dir)).toEqual([]);
    await expect(out.cleanup()).resolves.toBeUndefined(); // idempotent
  });

  it("fails with compression_failed when still too big and leaves no temp files", async () => {
    const fetch = routedFetch(() => streamResponse(30 * MB, { chunkSize: MB }));
    const { run } = fakeRun(21 * MB);
    await expect(prepareVideo(IG, { ...base(), fetch, run })).rejects.toMatchObject({ code: "compression_failed" });
    expect(await listDir(tmp.dir)).toEqual([]);
  });

  it("fails with video_too_large for oversize downloads", async () => {
    const fetch = routedFetch(() => streamResponse(50 * MB, { headers: { "content-length": String(50 * MB) } }));
    await expect(prepareVideo(IG, { ...base(), fetch })).rejects.toMatchObject({ code: "video_too_large" });
    expect(await listDir(tmp.dir)).toEqual([]);
  });

  it("surfaces scrape failures as scrape_failed and never downloads", async () => {
    const fetch = scriptedFetch([new Response("", { status: 500 })]);
    await expect(prepareVideo(IG, { ...base(), fetch })).rejects.toMatchObject({ code: "scrape_failed" });
    expect(fetch.calls.every((c) => c.url.startsWith("https://apihut.in"))).toBe(true);
  });

  it("surfaces download failures as download_failed", async () => {
    const fetch = routedFetch(() => new Response("", { status: 404 }));
    await expect(prepareVideo(IG, { ...base(), fetch })).rejects.toMatchObject({ code: "download_failed" });
  });

  describe("source chain", () => {
    const tiktok = "https://www.tiktok.com/@a/video/1";
    const writing = (name: "native" | "apihut", bytes: number, extra: { downloaderVersion?: string } = {}): VideoSource => ({
      name,
      async acquire(_url, _platform, limits) {
        const filePath = `${limits.workDir}/video.mp4`;
        await writeFile(filePath, Buffer.alloc(bytes));
        return { filePath, sizeBytes: bytes, contentType: "video/mp4", ...extra };
      },
    });
    const failing = (name: "native" | "apihut", code: ConstructorParameters<typeof MediaError>[0]): VideoSource => ({
      name,
      async acquire() {
        throw new MediaError(code, `msg:${code}`);
      },
    });

    it("reports the winning source and downloader version, and cleans everything up", async () => {
      const out = await prepareVideo(tiktok, {
        tmpDir: tmp.dir,
        sources: [writing("native", 2 * MB, { downloaderVersion: "2026.10.26" }), writing("apihut", 1)],
      });
      expect(out).toMatchObject({ source: "native", downloaderVersion: "2026.10.26", wasCompressed: false, platform: "tiktok" });
      await out.cleanup();
      expect(await listDir(tmp.dir)).toEqual([]);
    });

    it("falls through from a blocked native download to apihut", async () => {
      const out = await prepareVideo(tiktok, {
        tmpDir: tmp.dir,
        sources: [failing("native", "platform_blocked"), writing("apihut", 2 * MB)],
      });
      expect(out.source).toBe("apihut");
      expect(out.downloaderVersion).toBeUndefined();
      await out.cleanup();
      expect(await listDir(tmp.dir)).toEqual([]);
    });

    it("compresses a native download over the Gemini limit and removes both files on cleanup", async () => {
      const { run } = fakeRun(1 * MB);
      const out = await prepareVideo(tiktok, { tmpDir: tmp.dir, run, sources: [writing("native", 30 * MB)] });
      expect(out).toMatchObject({ source: "native", wasCompressed: true, originalSizeBytes: 30 * MB });
      await out.cleanup();
      expect(await listDir(tmp.dir)).toEqual([]);
    });

    it("surfaces a terminal native failure without trying apihut, leaving no temp files", async () => {
      const apihut = writing("apihut", 1);
      const spy = { ...apihut, acquire: vi.fn(apihut.acquire) };
      const err = await prepareVideo(tiktok, {
        tmpDir: tmp.dir,
        sources: [failing("native", "video_unavailable"), spy],
      }).catch((e) => e);
      expect(err.code).toBe("video_unavailable");
      expect(spy.acquire).not.toHaveBeenCalled();
      expect(await listDir(tmp.dir)).toEqual([]);
    });

    it("fails clearly with no sources configured", async () => {
      const err = await prepareVideo(tiktok, { tmpDir: tmp.dir, sources: [] }).catch((e) => e);
      expect(err).toBeInstanceOf(MediaError);
    });
  });
});
