import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { downloadVideo, isPublicHttpUrl } from "./download";
import { MediaError } from "./errors";
import { listDir, noSleep, recordingSleep, scriptedFetch, streamResponse, useTmpDir } from "./test-utils";

const URL_ = "https://cdn.example.com/clip.webm?sig=1";
const tmp = useTmpDir();

describe("downloadVideo", () => {
  it("streams the body to a temp file and resolves the content type", async () => {
    const fetch = scriptedFetch([streamResponse(5000, { headers: { "content-type": "video/webm" } })]);
    const result = await downloadVideo(URL_, { fetch, sleep: noSleep, tmpDir: tmp.dir });
    expect(result.sizeBytes).toBe(5000);
    expect(result.contentType).toBe("video/webm");
    expect((await readFile(result.filePath)).length).toBe(5000);
    expect(await listDir(tmp.dir)).toEqual([result.filePath.split("/").pop()]);
  });

  it("falls back to the URL extension for generic content types", async () => {
    const fetch = scriptedFetch([streamResponse(10, { headers: { "content-type": "application/octet-stream" } })]);
    const result = await downloadVideo(URL_, { fetch, sleep: noSleep, tmpDir: tmp.dir });
    expect(result.contentType).toBe("video/webm");
  });

  it("retries transient failures then succeeds, backing off exponentially", async () => {
    const fetch = scriptedFetch([new Response("", { status: 502 }), new TypeError("fetch failed"), () => streamResponse(100)]);
    const { sleep, delays } = recordingSleep();
    const result = await downloadVideo(URL_, { fetch, sleep, backoffMs: 50, tmpDir: tmp.dir });
    expect(result.sizeBytes).toBe(100);
    expect(fetch.calls).toHaveLength(3);
    expect(delays).toEqual([50, 100]);
  });

  it("retries a stream that dies mid-body and removes the partial file", async () => {
    const broken = () =>
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new Uint8Array(10));
            c.error(new Error("connection reset"));
          },
        }),
      );
    const fetch = scriptedFetch([broken, () => streamResponse(64)]);
    const result = await downloadVideo(URL_, { fetch, sleep: noSleep, tmpDir: tmp.dir });
    expect(result.sizeBytes).toBe(64);
    expect(await listDir(tmp.dir)).toHaveLength(1);
  });

  it("fails with download_failed when retries are exhausted, leaving no files", async () => {
    const fetch = scriptedFetch([new Response("", { status: 503 })]);
    const err = await downloadVideo(URL_, { fetch, sleep: noSleep, retries: 2, tmpDir: tmp.dir }).catch((e) => e);
    expect(err).toBeInstanceOf(MediaError);
    expect(err.code).toBe("download_failed");
    expect(fetch.calls).toHaveLength(3);
    expect(await listDir(tmp.dir)).toEqual([]);
  });

  it.each([403, 404, 410])("does not retry a %i", async (status) => {
    const fetch = scriptedFetch([new Response("", { status })]);
    await expect(downloadVideo(URL_, { fetch, sleep: noSleep, tmpDir: tmp.dir })).rejects.toMatchObject({ code: "download_failed" });
    expect(fetch.calls).toHaveLength(1);
  });

  it("retries 429", async () => {
    const fetch = scriptedFetch([new Response("", { status: 429 }), () => streamResponse(8)]);
    await expect(downloadVideo(URL_, { fetch, sleep: noSleep, tmpDir: tmp.dir })).resolves.toMatchObject({ sizeBytes: 8 });
  });

  it("rejects from Content-Length up front without reading the body", async () => {
    let cancelled = false;
    const res = new Response(
      new ReadableStream({
        pull: () => new Promise(() => {}), // would hang forever if we tried to read it
        cancel() {
          cancelled = true;
        },
      }),
      { headers: { "content-length": "5000" } },
    );
    const fetch = scriptedFetch([res]);
    const err = await downloadVideo(URL_, { fetch, sleep: noSleep, maxBytes: 1000, tmpDir: tmp.dir }).catch((e) => e);
    expect(err).toMatchObject({ code: "video_too_large" });
    expect(fetch.calls).toHaveLength(1);
    expect(cancelled).toBe(true);
    expect(await listDir(tmp.dir)).toEqual([]);
  });

  it("aborts mid-stream when bytes exceed the cap (no Content-Length) and deletes the partial file", async () => {
    const fetch = scriptedFetch([() => streamResponse(10_000, { chunkSize: 500 })]);
    const err = await downloadVideo(URL_, { fetch, sleep: noSleep, maxBytes: 2000, tmpDir: tmp.dir }).catch((e) => e);
    expect(err).toBeInstanceOf(MediaError);
    expect(err.code).toBe("video_too_large");
    expect(fetch.calls).toHaveLength(1); // not retried
    expect(await listDir(tmp.dir)).toEqual([]);
  });

  it("catches a lying Content-Length", async () => {
    const fetch = scriptedFetch([() => streamResponse(10_000, { headers: { "content-length": "10" } })]);
    await expect(downloadVideo(URL_, { fetch, sleep: noSleep, maxBytes: 2000, tmpDir: tmp.dir })).rejects.toMatchObject({ code: "video_too_large" });
    expect(await listDir(tmp.dir)).toEqual([]);
  });

  it("accepts a download exactly at the cap", async () => {
    const fetch = scriptedFetch([streamResponse(2000)]);
    await expect(downloadVideo(URL_, { fetch, sleep: noSleep, maxBytes: 2000, tmpDir: tmp.dir })).resolves.toMatchObject({ sizeBytes: 2000 });
  });

  it("times out a stalled attempt and retries", async () => {
    const stalled = () =>
      new Response(new ReadableStream({ pull: () => new Promise(() => {}) }));
    const fetch = scriptedFetch([stalled, () => streamResponse(20)]);
    const result = await downloadVideo(URL_, { fetch, sleep: noSleep, timeoutMs: 50, tmpDir: tmp.dir });
    expect(result.sizeBytes).toBe(20);
    expect(fetch.calls).toHaveLength(2);
    expect(await listDir(tmp.dir)).toHaveLength(1);
  });

  it("treats an empty body as a failed attempt", async () => {
    const fetch = scriptedFetch([streamResponse(0)]);
    await expect(downloadVideo(URL_, { fetch, sleep: noSleep, retries: 1, tmpDir: tmp.dir })).rejects.toMatchObject({ code: "download_failed" });
    expect(await listDir(tmp.dir)).toEqual([]);
  });

  it("refuses non-http(s) URLs without calling fetch", async () => {
    const fetch = scriptedFetch([streamResponse(1)]);
    await expect(downloadVideo("file:///etc/passwd", { fetch, tmpDir: tmp.dir })).rejects.toMatchObject({ code: "download_failed" });
    expect(fetch.calls).toHaveLength(0);
  });
});

describe("isPublicHttpUrl (SSRF guard)", () => {
  it.each([
    "https://cdn.example.com/clip.mp4",
    "http://video.fbcdn.net/v/t42/clip.mp4?sig=1",
    "https://8.8.8.8/x",
    "https://172.15.0.1/x", // just outside 172.16/12
    "https://172.32.0.1/x",
    "https://100.63.0.1/x", // just outside CGNAT
    "https://[2606:4700:4700::1111]/x",
    "https://[::ffff:8.8.8.8]/x", // mapped public v4
  ])("allows %s", (url) => {
    expect(isPublicHttpUrl(url)).toBe(true);
  });

  it.each([
    "file:///etc/passwd",
    "ftp://cdn.example.com/clip.mp4",
    "gopher://cdn.example.com/",
    "javascript:alert(1)",
    "not a url",
    "",
    "http://localhost/x",
    "http://LOCALHOST:8080/x",
    "http://foo.localhost/x",
    "http://metadata/computeMetadata/v1/",
    "http://metadata.google.internal/computeMetadata/v1/",
    "http://printer.local/x",
    "http://localhost./x",
    "http://127.0.0.1/x",
    "http://127.1/x", // normalized to 127.0.0.1
    "http://2130706433/x", // decimal 127.0.0.1
    "http://0x7f.0.0.1/x",
    "http://0.0.0.0/x",
    "http://10.0.0.5/x",
    "http://172.16.0.1/x",
    "http://172.31.255.255/x",
    "http://192.168.1.1/x",
    "http://169.254.169.254/latest/meta-data/",
    "http://169.254.0.1/x",
    "http://100.64.0.1/x",
    "http://100.127.255.255/x",
    "http://198.18.0.1/x",
    "http://224.0.0.1/x",
    "http://255.255.255.255/x",
    "http://[::1]/x",
    "http://[::]/x",
    "http://[fe80::1]/x",
    "http://[fc00::1]/x",
    "http://[fd12:3456::1]/x",
    "http://[ff02::1]/x",
    "http://[::ffff:127.0.0.1]/x",
    "http://[::ffff:10.0.0.1]/x",
    "http://[::ffff:169.254.169.254]/x",
    "http://[64:ff9b::7f00:1]/x",
    "http://[2002:7f00:1::]/x", // 6to4 embedding 127.0.0.1
  ])("rejects %s", (url) => {
    expect(isPublicHttpUrl(url)).toBe(false);
  });
});

describe("downloadVideo SSRF protection", () => {
  it.each(["http://169.254.169.254/latest/meta-data/", "http://localhost:3000/x", "http://[::1]/x"])(
    "refuses %s without calling fetch",
    async (url) => {
      const fetch = scriptedFetch([streamResponse(1)]);
      const err = await downloadVideo(url, { fetch, sleep: noSleep, tmpDir: tmp.dir }).catch((e) => e);
      expect(err).toBeInstanceOf(MediaError);
      expect(err.code).toBe("download_failed");
      expect(err.message).not.toContain("169.254");
      expect(fetch.calls).toHaveLength(0);
    },
  );

  it("follows a redirect to a public host", async () => {
    const fetch = scriptedFetch([
      new Response("", { status: 302, headers: { location: "https://cdn2.example.com/real.mp4" } }),
      () => streamResponse(30),
    ]);
    const result = await downloadVideo(URL_, { fetch, sleep: noSleep, tmpDir: tmp.dir });
    expect(result.sizeBytes).toBe(30);
    expect(fetch.calls.map((c) => c.url)).toEqual([URL_, "https://cdn2.example.com/real.mp4"]);
    expect(fetch.calls.every((c) => c.init?.redirect === "manual")).toBe(true);
  });

  it("blocks a redirect that bounces to the metadata IP, without retrying", async () => {
    const fetch = scriptedFetch([
      new Response("", { status: 301, headers: { location: "http://169.254.169.254/latest/meta-data/" } }),
    ]);
    await expect(downloadVideo(URL_, { fetch, sleep: noSleep, tmpDir: tmp.dir })).rejects.toMatchObject({
      code: "download_failed",
    });
    expect(fetch.calls).toHaveLength(1);
    expect(await listDir(tmp.dir)).toEqual([]);
  });

  it("gives up on a redirect loop", async () => {
    const loop = () => new Response("", { status: 302, headers: { location: URL_ } });
    const fetch = scriptedFetch([loop]);
    await expect(downloadVideo(URL_, { fetch, sleep: noSleep, tmpDir: tmp.dir })).rejects.toMatchObject({
      code: "download_failed",
    });
    expect(fetch.calls.length).toBeLessThanOrEqual(6);
  });
});
