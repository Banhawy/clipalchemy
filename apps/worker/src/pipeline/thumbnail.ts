import { randomUUID } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createSpawnRunner, type RunCommand } from "../media";

export interface ThumbnailDeps {
  /** ffmpeg runner (defaults to child_process.spawn with a 30s timeout). */
  run?: RunCommand;
  tmpDir?: string;
  readFile?: (path: string) => Promise<Buffer>;
}

export const THUMBNAIL_MAX_WIDTH = 640;

/** Pure: ffmpeg argv that grabs one frame at `atSec`, scaled to <= 640px wide (never upscaled). */
export function buildThumbnailArgs(videoPath: string, outputPath: string, atSec: number): string[] {
  return [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-ss",
    String(atSec),
    "-i",
    videoPath,
    "-frames:v",
    "1",
    "-vf",
    `scale='min(${THUMBNAIL_MAX_WIDTH},iw)':-2`,
    "-q:v",
    "4",
    outputPath,
  ];
}

/**
 * Extract a JPEG thumbnail (one frame ~1s in, falling back to the first frame
 * for clips shorter than a second). NON-FATAL by design: any failure resolves
 * `null` and the job carries on without a thumbnail.
 */
export async function extractThumbnail(
  videoPath: string,
  deps: ThumbnailDeps = {},
): Promise<Buffer | null> {
  const run = deps.run ?? createSpawnRunner(30_000);
  const read = deps.readFile ?? readFile;
  const outputPath = path.join(deps.tmpDir ?? tmpdir(), `clipalchemy-thumb-${randomUUID()}.jpg`);

  try {
    for (const atSec of [1, 0]) {
      try {
        await run("ffmpeg", buildThumbnailArgs(videoPath, outputPath, atSec));
        const data = await read(outputPath);
        if (data.length > 0) return data;
      } catch {
        // seeking past the end yields no frame / non-zero exit; try the next position
      }
    }
    return null;
  } finally {
    await rm(outputPath, { force: true }).catch(() => {});
  }
}
