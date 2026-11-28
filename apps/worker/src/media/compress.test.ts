import { writeFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { GEMINI_INLINE_LIMIT_BYTES, planCompression } from "../lib";
import { buildFfmpegArgs, compressVideo, videoBitrateFor, type RunCommand } from "./compress";
import { MediaError } from "./errors";
import { listDir, useTmpDir } from "./test-utils";

const plan = planCompression(30 * 1024 * 1024)!;

/** Fake ffprobe/ffmpeg: ffprobe prints `duration`; ffmpeg writes `outputBytes` to its last arg. */
function fakeRun(opts: { duration?: string; outputBytes?: number; ffmpegFails?: boolean; probeFails?: boolean }) {
  const calls: { cmd: string; args: string[] }[] = [];
  const run: RunCommand = async (cmd, args) => {
    calls.push({ cmd, args });
    if (cmd === "ffprobe") {
      if (opts.probeFails) throw new Error("ffprobe boom");
      return { stdout: `${opts.duration ?? "30.000000"}\n`, stderr: "" };
    }
    if (opts.ffmpegFails) {
      // Simulate ffmpeg having created a partial output before dying.
      await writeFile(args[args.length - 1]!, "partial");
      throw new Error("ffmpeg exited with 1: secret stderr");
    }
    await writeFile(args[args.length - 1]!, Buffer.alloc(opts.outputBytes ?? 1000));
    return { stdout: "", stderr: "" };
  };
  return { run, calls };
}

describe("buildFfmpegArgs", () => {
  it("builds the expected argv with a known duration", () => {
    // 18,874,368 bytes * 8 / 60s = 2,516,582 bps total; minus 64k audio.
    const args = buildFfmpegArgs(plan, "/in/a.mp4", "/out/b.mp4", { durationSec: 60 });
    expect(args).toEqual([
      "-hide_banner", "-loglevel", "error", "-y",
      "-i", "/in/a.mp4",
      "-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn",
      "-c:v", "libx264", "-preset", "fast", "-crf", "28",
      "-vf", "scale=-2:'trunc(min(480,ih)/2)*2'",
      "-r", "24", "-pix_fmt", "yuv420p",
      "-maxrate", "2452582", "-bufsize", "4905164",
      "-c:a", "aac", "-b:a", "64000",
      "-movflags", "+faststart", "-f", "mp4",
      "/out/b.mp4",
    ]);
  });

  it("omits maxrate/bufsize when duration is unknown", () => {
    const args = buildFfmpegArgs(plan, "in", "out");
    expect(args).not.toContain("-maxrate");
    expect(args).not.toContain("-bufsize");
    expect(args.at(-1)).toBe("out");
  });

  it("always overwrites, uses faststart, and ends with the output path", () => {
    const args = buildFfmpegArgs(plan, "in", "out", { durationSec: 10 });
    expect(args).toContain("-y");
    expect(args[args.indexOf("-movflags") + 1]).toBe("+faststart");
    expect(args.at(-1)).toBe("out");
  });

  it("reflects plan height/fps/crf", () => {
    const args = buildFfmpegArgs({ ...plan, height: 360, fps: 15, crf: 31 }, "i", "o");
    expect(args[args.indexOf("-vf") + 1]).toContain("min(360,ih)");
    expect(args[args.indexOf("-r") + 1]).toBe("15");
    expect(args[args.indexOf("-crf") + 1]).toBe("31");
  });
});

describe("videoBitrateFor", () => {
  it("is null without a usable duration", () => {
    expect(videoBitrateFor(1000, null)).toBeNull();
    expect(videoBitrateFor(1000, 0)).toBeNull();
    expect(videoBitrateFor(1000, Number.NaN)).toBeNull();
  });
  it("floors at the minimum for very long clips", () => {
    expect(videoBitrateFor(plan.targetBytes, 100_000)).toBe(150_000);
  });
});

describe("compressVideo", () => {
  const tmp = useTmpDir();

  it("probes duration, runs ffmpeg with bitrate caps, and returns the output file", async () => {
    const { run, calls } = fakeRun({ duration: "60", outputBytes: 5000 });
    const out = await compressVideo("/in.mp4", plan, { run, tmpDir: tmp.dir });
    expect(out).toMatchObject({ sizeBytes: 5000, mimeType: "video/mp4" });
    expect(out.filePath.startsWith(tmp.dir)).toBe(true);
    expect(calls.map((c) => c.cmd)).toEqual(["ffprobe", "ffmpeg"]);
    expect(calls[0]!.args).toContain("/in.mp4");
    expect(calls[1]!.args).toEqual(buildFfmpegArgs(plan, "/in.mp4", out.filePath, { durationSec: 60 }));
    expect(await listDir(tmp.dir)).toHaveLength(1);
  });

  it("still compresses when ffprobe fails (no bitrate cap)", async () => {
    const { run, calls } = fakeRun({ probeFails: true });
    await compressVideo("/in.mp4", plan, { run, tmpDir: tmp.dir });
    expect(calls[1]!.args).not.toContain("-maxrate");
  });

  it("fails with compression_failed if the output is still over the limit, and deletes it", async () => {
    const { run } = fakeRun({ outputBytes: 4096 });
    const err = await compressVideo("/in.mp4", plan, { run, tmpDir: tmp.dir, maxOutputBytes: 4000 }).catch((e) => e);
    expect(err).toBeInstanceOf(MediaError);
    expect(err.code).toBe("compression_failed");
    expect(await listDir(tmp.dir)).toEqual([]);
  });

  it("uses the Gemini inline limit by default", async () => {
    // Sparse-ish: can't write 20MB cheaply in a fake? 20MB+1 zero buffer is fine.
    const { run } = fakeRun({ outputBytes: GEMINI_INLINE_LIMIT_BYTES + 1 });
    await expect(compressVideo("/in.mp4", plan, { run, tmpDir: tmp.dir })).rejects.toMatchObject({ code: "compression_failed" });
    expect(await listDir(tmp.dir)).toEqual([]);
  });

  it("maps an ffmpeg failure to compression_failed, hides stderr, and cleans the partial output", async () => {
    const { run } = fakeRun({ ffmpegFails: true });
    const err = (await compressVideo("/in.mp4", plan, { run, tmpDir: tmp.dir }).catch((e) => e)) as MediaError;
    expect(err.code).toBe("compression_failed");
    expect(err.message).not.toContain("secret stderr");
    expect((err.cause as Error).message).toContain("secret stderr");
    expect(await listDir(tmp.dir)).toEqual([]);
  });

  it("fails with compression_failed when ffmpeg produced no output file", async () => {
    const run: RunCommand = async () => ({ stdout: "10", stderr: "" });
    await expect(compressVideo("/in.mp4", plan, { run, tmpDir: tmp.dir })).rejects.toMatchObject({ code: "compression_failed" });
  });
});
