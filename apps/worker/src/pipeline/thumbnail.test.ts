import { writeFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import type { RunCommand } from "../media";
import { buildThumbnailArgs, extractThumbnail } from "./thumbnail";
import { listDir, useTmpDir } from "../media/test-utils";

const tmp = useTmpDir();

/** Fake ffmpeg: writes `jpeg` to the output path (last arg) when `succeedAt` matches the -ss value. */
function fakeRunner(opts: { succeedAt?: number[]; jpeg?: Buffer } = {}) {
  const calls: string[][] = [];
  const run: RunCommand = vi.fn(async (_cmd, args) => {
    calls.push(args);
    const at = Number(args[args.indexOf("-ss") + 1]);
    if (!(opts.succeedAt ?? [1]).includes(at)) throw new Error("ffmpeg exited with 1");
    await writeFile(args[args.length - 1]!, opts.jpeg ?? Buffer.from("jpegdata"));
    return { stdout: "", stderr: "" };
  });
  return { run, calls };
}

describe("buildThumbnailArgs", () => {
  it("seeks, grabs one frame and scales to <= 640px wide without upscaling", () => {
    const args = buildThumbnailArgs("/in.mp4", "/out.jpg", 1);
    expect(args.slice(args.indexOf("-ss"), args.indexOf("-ss") + 4)).toEqual(["-ss", "1", "-i", "/in.mp4"]);
    expect(args).toContain("-frames:v");
    expect(args[args.indexOf("-vf") + 1]).toBe("scale='min(640,iw)':-2");
    expect(args.at(-1)).toBe("/out.jpg");
  });
});

describe("extractThumbnail", () => {
  it("returns the JPEG bytes and removes its temp file", async () => {
    const { run, calls } = fakeRunner();
    const out = await extractThumbnail("/in.mp4", { run, tmpDir: tmp.dir });
    expect(out?.toString()).toBe("jpegdata");
    expect(calls).toHaveLength(1);
    expect(await listDir(tmp.dir)).toEqual([]);
  });

  it("falls back to the first frame for clips shorter than 1s", async () => {
    const { run, calls } = fakeRunner({ succeedAt: [0] });
    const out = await extractThumbnail("/in.mp4", { run, tmpDir: tmp.dir });
    expect(out).not.toBeNull();
    expect(calls).toHaveLength(2);
  });

  it("resolves null (never throws) when ffmpeg fails", async () => {
    const { run } = fakeRunner({ succeedAt: [] });
    await expect(extractThumbnail("/in.mp4", { run, tmpDir: tmp.dir })).resolves.toBeNull();
    expect(await listDir(tmp.dir)).toEqual([]);
  });

  it("resolves null when ffmpeg 'succeeds' but writes an empty file", async () => {
    const { run } = fakeRunner({ jpeg: Buffer.alloc(0), succeedAt: [0, 1] });
    await expect(extractThumbnail("/in.mp4", { run, tmpDir: tmp.dir })).resolves.toBeNull();
  });

  it("resolves null when the runner can't even spawn (ffmpeg not installed)", async () => {
    const run: RunCommand = async () => {
      throw Object.assign(new Error("spawn ffmpeg ENOENT"), { code: "ENOENT" });
    };
    await expect(extractThumbnail("/in.mp4", { run, tmpDir: tmp.dir })).resolves.toBeNull();
  });
});
