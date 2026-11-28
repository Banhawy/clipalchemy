import { writeFile } from "node:fs/promises";
import path from "node:path";
import type { JobFailureCode } from "@clipalchemy/contract";
import { describe, expect, it } from "vitest";
import { acquireVideo, orderSources, pickMostInformative } from "./chain";
import { MediaError } from "./errors";
import type { AcquireLimits, SourceName, VideoSource } from "./source";
import { listDir, useTmpDir } from "./test-utils";

const URL_ = "https://www.tiktok.com/@a/video/1";

interface Script {
  name: SourceName;
  /** Throw this (after writing a partial file) instead of succeeding. */
  fail?: MediaError | Error;
  /** Pretend the attempt took this long (advances the fake clock). */
  takes?: number;
  version?: string;
}

function fakeSource(script: Script, log: Array<{ name: SourceName; limits: AcquireLimits }>, clock: { t: number }): VideoSource {
  return {
    name: script.name,
    async acquire(_url, _platform, limits) {
      log.push({ name: script.name, limits });
      const filePath = path.join(limits.workDir, "video.mp4");
      await writeFile(filePath, Buffer.alloc(16));
      clock.t += script.takes ?? 0;
      if (script.fail) throw script.fail;
      return {
        filePath,
        sizeBytes: 16,
        contentType: "video/mp4",
        ...(script.version && { downloaderVersion: script.version }),
      };
    },
  };
}

const fail = (code: JobFailureCode, opts?: { terminal?: boolean }) =>
  new MediaError(code, `msg:${code}`, opts);

describe("acquireVideo", () => {
  const tmp = useTmpDir();

  function run(scripts: Script[], deps: Partial<Parameters<typeof acquireVideo>[3]> = {}) {
    const log: Array<{ name: SourceName; limits: AcquireLimits }> = [];
    const clock = { t: 0 };
    const sources = scripts.map((s) => fakeSource(s, log, clock));
    const result = acquireVideo(URL_, "tiktok", sources, { tmpDir: tmp.dir, now: () => clock.t, ...deps });
    return { result, log, clock };
  }

  it("returns the first source's video and reports which source won", async () => {
    const { result, log } = run([{ name: "native", version: "2026.10.26" }, { name: "apihut" }]);
    const video = await result;
    expect(video.source).toBe("native");
    expect(video.downloaderVersion).toBe("2026.10.26");
    expect(video.contentType).toBe("video/mp4");
    expect(log.map((l) => l.name)).toEqual(["native"]); // never touched the fallback
    await video.cleanup();
  });

  it("falls through on retryable failures and reports the later source as the winner", async () => {
    for (const code of ["platform_blocked", "timeout", "download_failed", "scrape_failed", "unknown"] as const) {
      const { result, log } = run([{ name: "native", fail: fail(code) }, { name: "apihut" }]);
      const video = await result;
      expect(video.source, code).toBe("apihut");
      expect(log.map((l) => l.name)).toEqual(["native", "apihut"]);
      await video.cleanup();
    }
  });

  it("falls through when a source throws something that isn't a MediaError", async () => {
    const { result } = run([{ name: "native", fail: new Error("ENOENT spawn yt-dlp") }, { name: "apihut" }]);
    const video = await result;
    expect(video.source).toBe("apihut");
    await video.cleanup();
  });

  it("stops immediately on a terminal failure without trying later sources", async () => {
    for (const code of ["video_unavailable", "video_too_large", "unsupported_platform"] as const) {
      const { result, log } = run([{ name: "native", fail: fail(code) }, { name: "apihut" }]);
      const err = await result.catch((e) => e);
      expect(err, code).toBeInstanceOf(MediaError);
      expect(err.code).toBe(code);
      expect(log.map((l) => l.name)).toEqual(["native"]);
    }
  });

  it("lets a source mark a normally-terminal code as non-terminal (and vice versa)", async () => {
    // e.g. yt-dlp's "no suitable extractor" is unsupported_platform but another source may cope.
    const a = run([{ name: "native", fail: fail("unsupported_platform", { terminal: false }) }, { name: "apihut" }]);
    expect((await a.result).source).toBe("apihut");
    const b = run([{ name: "native", fail: fail("download_failed", { terminal: true }) }, { name: "apihut" }]);
    await expect(b.result).rejects.toMatchObject({ code: "download_failed" });
    expect(b.log).toHaveLength(1);
  });

  it("when every source fails, reports the most informative error, not the last one", async () => {
    const { result } = run([
      { name: "native", fail: fail("platform_blocked") },
      { name: "apihut", fail: fail("scrape_failed") },
    ]);
    await expect(result).rejects.toMatchObject({ code: "platform_blocked", message: "msg:platform_blocked" });
  });

  it("throws the failure itself (a MediaError carrying a contract code) when there is only one source", async () => {
    const { result } = run([{ name: "apihut", fail: fail("scrape_failed") }]);
    const err = await result.catch((e) => e);
    expect(err).toBeInstanceOf(MediaError);
    expect(err.code).toBe("scrape_failed");
  });

  it("wraps a non-MediaError failure in a safe download_failed error (no raw message leaks)", async () => {
    const { result } = run([{ name: "native", fail: new Error("spawn /secret/path/yt-dlp ENOENT") }]);
    const err = await result.catch((e) => e);
    expect(err).toBeInstanceOf(MediaError);
    expect(err.code).toBe("download_failed");
    expect(err.message).not.toContain("/secret/path");
  });

  it("removes the temp artifacts of failed sources, and of the winner once cleaned up", async () => {
    const { result } = run([{ name: "native", fail: fail("platform_blocked") }, { name: "apihut" }]);
    const video = await result;
    // The failed attempt's work dir is gone; only the winner's remains.
    expect(await listDir(tmp.dir)).toHaveLength(1);
    await video.cleanup();
    expect(await listDir(tmp.dir)).toEqual([]);
    await video.cleanup(); // idempotent
  });

  it("leaves nothing behind when all sources fail or a terminal failure stops the chain", async () => {
    await run([{ name: "native", fail: fail("platform_blocked") }, { name: "apihut", fail: fail("timeout") }]).result.catch(() => {});
    await run([{ name: "native", fail: fail("video_unavailable") }, { name: "apihut" }]).result.catch(() => {});
    expect(await listDir(tmp.dir)).toEqual([]);
  });

  it("hands each source its size cap, a work dir inside tmpDir, and a timeout", async () => {
    const { result, log } = run([{ name: "native" }], { maxBytes: 1234, attemptTimeoutMs: 5000, budgetMs: 100_000 });
    const video = await result;
    const limits = log[0]!.limits;
    expect(limits.maxBytes).toBe(1234);
    expect(limits.timeoutMs).toBe(5000);
    expect(path.dirname(limits.workDir)).toBe(tmp.dir);
    await video.cleanup();
  });

  describe("time budget", () => {
    const opts = { budgetMs: 100_000, attemptTimeoutMs: 60_000, minAttemptMs: 10_000 };

    it("caps an attempt so a fallback can still run (reserves minAttemptMs per remaining source)", async () => {
      const { result, log } = run([{ name: "native" }, { name: "apihut" }], { ...opts, budgetMs: 50_000 });
      await (await result).cleanup();
      expect(log[0]!.limits.timeoutMs).toBe(40_000); // 50s budget - 10s reserved for the fallback
    });

    it("does not reserve time for sources that don't exist", async () => {
      const { result, log } = run([{ name: "native" }], { ...opts, budgetMs: 50_000 });
      await (await result).cleanup();
      expect(log[0]!.limits.timeoutMs).toBe(50_000);
    });

    it("gives the fallback only what is left of the budget", async () => {
      const { result, log } = run(
        [{ name: "native", fail: fail("timeout"), takes: 55_000 }, { name: "apihut" }],
        opts,
      );
      await (await result).cleanup();
      expect(log[1]!.limits.timeoutMs).toBe(45_000);
    });

    it("stops early, reporting the best failure, when too little budget remains for another attempt", async () => {
      const { result, log } = run(
        [{ name: "native", fail: fail("platform_blocked"), takes: 95_000 }, { name: "apihut" }],
        opts,
      );
      await expect(result).rejects.toMatchObject({ code: "platform_blocked" });
      expect(log.map((l) => l.name)).toEqual(["native"]); // apihut never started
    });

    it("always makes the first attempt, even with a tiny budget", async () => {
      const { result, log } = run([{ name: "native" }], { ...opts, budgetMs: 1 });
      await (await result).cleanup();
      expect(log).toHaveLength(1);
      expect(log[0]!.limits.timeoutMs).toBeGreaterThan(0);
    });
  });

  it("abandons a source that ignores its time limit and falls through, as a retryable timeout", async () => {
    const hung: VideoSource = { name: "native", acquire: () => new Promise(() => {}) };
    const ok = fakeSource({ name: "apihut" }, [], { t: 0 });
    const started = Date.now();
    const video = await acquireVideo(URL_, "tiktok", [hung, ok], {
      tmpDir: tmp.dir,
      attemptTimeoutMs: 1_000, // the chain's floor
      graceMs: 0,
    });
    expect(video.source).toBe("apihut");
    expect(Date.now() - started).toBeLessThan(5_000);
    await video.cleanup();
    expect(await listDir(tmp.dir)).toEqual([]);
  });

  it("reports a hung lone source as a timeout error", async () => {
    const hung: VideoSource = { name: "native", acquire: () => new Promise(() => {}) };
    const err = await acquireVideo(URL_, "tiktok", [hung], { tmpDir: tmp.dir, attemptTimeoutMs: 1_000, graceMs: 0 }).catch((e) => e);
    expect(err).toMatchObject({ code: "timeout" });
    expect(await listDir(tmp.dir)).toEqual([]);
  });

  it("reports each failed attempt to the observer with safe fields only", async () => {
    const seen: Array<{ source: SourceName; code: string }> = [];
    const { result } = run([{ name: "native", fail: fail("platform_blocked") }, { name: "apihut" }], {
      onAttemptFailed: (source, err) => seen.push({ source, code: err.code }),
    });
    await (await result).cleanup();
    expect(seen).toEqual([{ source: "native", code: "platform_blocked" }]);
  });

  it("fails clearly when no source is configured", async () => {
    const err = await acquireVideo(URL_, "tiktok", [], { tmpDir: tmp.dir }).catch((e) => e);
    expect(err).toBeInstanceOf(MediaError);
    expect(err.code).toBe("download_failed");
  });
});

describe("pickMostInformative", () => {
  const e = (code: JobFailureCode) => new MediaError(code, code);
  it("ranks blocked > timeout > vendor failures > unsupported > unknown", () => {
    expect(pickMostInformative([e("download_failed"), e("platform_blocked")]).code).toBe("platform_blocked");
    expect(pickMostInformative([e("scrape_failed"), e("timeout")]).code).toBe("timeout");
    expect(pickMostInformative([e("unsupported_platform"), e("scrape_failed")]).code).toBe("scrape_failed");
    expect(pickMostInformative([e("unknown"), e("unsupported_platform")]).code).toBe("unsupported_platform");
  });
  it("breaks ties in favour of the earlier (higher-priority) source", () => {
    const first = new MediaError("download_failed", "first");
    const second = new MediaError("scrape_failed", "second");
    expect(pickMostInformative([first, second])).toBe(first);
  });
});

describe("orderSources", () => {
  const native = { name: "native" } as VideoSource;
  const importly = { name: "importly" } as VideoSource;
  const apihut = { name: "apihut" } as VideoSource;
  const all = { native, importly, apihut };
  const names = (xs: VideoSource[]) => xs.map((s) => s.name);

  it("follows the configured order exactly", () => {
    expect(names(orderSources(["native", "importly", "apihut"], all))).toEqual(["native", "importly", "apihut"]);
    expect(names(orderSources(["importly", "native"], all))).toEqual(["importly", "native"]);
    expect(names(orderSources(["apihut", "native"], all))).toEqual(["apihut", "native"]);
    expect(names(orderSources(["native"], all))).toEqual(["native"]);
    expect(names(orderSources(["importly"], all))).toEqual(["importly"]);
  });

  it("omits sources that aren't available (e.g. no API key)", () => {
    expect(names(orderSources(["native", "importly", "apihut"], { native, apihut }))).toEqual(["native", "apihut"]);
    expect(orderSources(["importly"], { native })).toEqual([]);
  });
});
