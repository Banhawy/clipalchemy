import { execFile, spawnSync } from "node:child_process";
import { stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { planCompression } from "../lib";
import { compressVideo, createSpawnRunner, probeDuration } from "./compress";
import { listDir, useTmpDir } from "./test-utils";

const exec = promisify(execFile);
const hasBin = (bin: string) => spawnSync(bin, ["-version"], { stdio: "ignore" }).status === 0;
const haveFfmpeg = hasBin("ffmpeg") && hasBin("ffprobe");

describe.skipIf(!haveFfmpeg)("compressVideo with real ffmpeg", () => {
  const tmp = useTmpDir();

  it("shrinks a synthetic clip into a smaller, playable mp4", async () => {
    const input = path.join(tmp.dir, "in.mp4");
    // 3s of 1280x720 test pattern with a sine tone, encoded at a high quality/bitrate.
    await exec("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "lavfi", "-i", "testsrc=size=1280x720:rate=30:duration=3",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=3",
      "-c:v", "libx264", "-crf", "10", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-shortest", input,
    ]);
    const originalSize = (await stat(input)).size;

    // Deliberately tiny plan so a 3s clip must be re-encoded smaller.
    const plan = { ...planCompression(30 * 1024 * 1024)!, targetBytes: 60_000, height: 240, fps: 12, crf: 34 };
    const out = await compressVideo(input, plan, { run: createSpawnRunner(60_000), tmpDir: tmp.dir });

    expect(out.sizeBytes).toBeGreaterThan(0);
    expect(out.sizeBytes).toBeLessThan(originalSize);

    // Playable: ffprobe reads it, ~3s long, height 240, video + audio streams.
    const duration = await probeDuration(out.filePath, createSpawnRunner());
    expect(duration).toBeGreaterThan(2);
    expect(duration).toBeLessThan(4.5);
    const { stdout } = await exec("ffprobe", [
      "-v", "error", "-show_entries", "stream=codec_type,height", "-of", "csv=p=0", out.filePath,
    ]);
    expect(stdout).toContain("video,240");
    expect(stdout).toContain("audio");

    // Only the input and the output remain.
    expect(await listDir(tmp.dir)).toHaveLength(2);
  }, 60_000);
});
