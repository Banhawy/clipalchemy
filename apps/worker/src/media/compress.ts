import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { GEMINI_INLINE_LIMIT_BYTES, type CompressionPlan } from "../lib";
import { MediaError } from "./errors";

export interface RunResult {
  stdout: string;
  stderr: string;
}

/** Runs a command to completion; must reject on spawn failure or non-zero exit. */
export type RunCommand = (cmd: string, args: string[]) => Promise<RunResult>;

export interface CompressDeps {
  /** Defaults to a `child_process.spawn` runner with a 3-minute kill timeout. */
  run?: RunCommand;
  /** Where to create the output file. Default os.tmpdir(). */
  tmpDir?: string;
  /** Hard ceiling for the compressed output. Default GEMINI_INLINE_LIMIT_BYTES. */
  maxOutputBytes?: number;
}

export interface CompressedVideo {
  filePath: string;
  sizeBytes: number;
  mimeType: "video/mp4";
}

const AUDIO_BITRATE_BPS = 64_000;
/** Never ask the encoder for less than this; below it the picture is unusable. */
const MIN_VIDEO_BITRATE_BPS = 150_000;

/**
 * Video bitrate (bits/s) that keeps `targetBytes` total for a clip of
 * `durationSec`, after reserving the audio track. Null when duration is unknown.
 */
export function videoBitrateFor(targetBytes: number, durationSec: number | null): number | null {
  if (durationSec === null || !Number.isFinite(durationSec) || durationSec <= 0) return null;
  const totalBps = (targetBytes * 8) / durationSec;
  return Math.max(MIN_VIDEO_BITRATE_BPS, Math.floor(totalBps - AUDIO_BITRATE_BPS));
}

/**
 * Pure: the ffmpeg argv for a compression plan. When `durationSec` is known,
 * `-maxrate`/`-bufsize` cap the bitrate so CRF encoding can't blow the size target.
 */
export function buildFfmpegArgs(
  plan: CompressionPlan,
  inputPath: string,
  outputPath: string,
  opts: { durationSec?: number | null } = {},
): string[] {
  // Height is capped at plan.height (never upscaled) and forced even; width is
  // derived from the aspect ratio and rounded to even (-2).
  const scale = `scale=-2:'trunc(min(${plan.height},ih)/2)*2'`;
  const args = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-i",
    inputPath,
    "-map",
    "0:v:0",
    "-map",
    "0:a:0?",
    "-sn",
    "-dn",
    "-c:v",
    plan.videoCodec,
    "-preset",
    "fast",
    "-crf",
    String(plan.crf),
    "-vf",
    scale,
    "-r",
    String(plan.fps),
    "-pix_fmt",
    "yuv420p",
  ];

  const videoBps = videoBitrateFor(plan.targetBytes, opts.durationSec ?? null);
  if (videoBps !== null) {
    args.push("-maxrate", String(videoBps), "-bufsize", String(videoBps * 2));
  }

  args.push(
    "-c:a",
    plan.audioCodec,
    "-b:a",
    String(AUDIO_BITRATE_BPS),
    "-movflags",
    "+faststart",
    "-f",
    "mp4",
    outputPath,
  );
  return args;
}

/** Default runner: spawn without a shell, collect (capped) output, kill on timeout. */
export function createSpawnRunner(timeoutMs = 180_000): RunCommand {
  const CAP = 64 * 1024;
  return (cmd, args) =>
    new Promise<RunResult>((resolve, reject) => {
      const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], timeout: timeoutMs });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d: Buffer) => {
        if (stdout.length < CAP) stdout += d.toString();
      });
      child.stderr.on("data", (d: Buffer) => {
        if (stderr.length < CAP) stderr += d.toString();
      });
      child.on("error", reject);
      child.on("close", (code, signal) => {
        if (code === 0) resolve({ stdout, stderr });
        else reject(new Error(`${cmd} exited with ${code ?? signal}: ${stderr.slice(-500)}`));
      });
    });
}

/** Clip duration in seconds via ffprobe, or null if it can't be determined. */
export async function probeDuration(inputPath: string, run: RunCommand): Promise<number | null> {
  try {
    const { stdout } = await run("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      inputPath,
    ]);
    const seconds = Number.parseFloat(stdout.trim());
    return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
  } catch {
    return null;
  }
}

const COMPRESSION_FAILED_MESSAGE =
  "We couldn't shrink this video enough to analyze it. Try a shorter clip.";

/**
 * Re-encode `inputPath` per `plan` into a new temp mp4. The input is left
 * untouched (the caller owns it). If the result still exceeds the Gemini inline
 * limit → MediaError("compression_failed"); the output is deleted on any failure.
 */
export async function compressVideo(
  inputPath: string,
  plan: CompressionPlan,
  deps: CompressDeps = {},
): Promise<CompressedVideo> {
  const run = deps.run ?? createSpawnRunner();
  const maxOutput = deps.maxOutputBytes ?? GEMINI_INLINE_LIMIT_BYTES;
  const outputPath = path.join(deps.tmpDir ?? tmpdir(), `clipalchemy-out-${randomUUID()}.mp4`);

  try {
    const durationSec = await probeDuration(inputPath, run);
    const args = buildFfmpegArgs(plan, inputPath, outputPath, { durationSec });
    try {
      await run("ffmpeg", args);
    } catch (cause) {
      throw new MediaError("compression_failed", COMPRESSION_FAILED_MESSAGE, { cause });
    }

    let sizeBytes: number;
    try {
      sizeBytes = (await stat(outputPath)).size;
    } catch (cause) {
      throw new MediaError("compression_failed", COMPRESSION_FAILED_MESSAGE, { cause });
    }
    if (sizeBytes === 0 || sizeBytes > maxOutput) {
      throw new MediaError("compression_failed", COMPRESSION_FAILED_MESSAGE, {
        cause: new Error(`compressed output is ${sizeBytes} bytes (limit ${maxOutput})`),
      });
    }
    return { filePath: outputPath, sizeBytes, mimeType: "video/mp4" };
  } catch (err) {
    await rm(outputPath, { force: true });
    throw err;
  }
}
