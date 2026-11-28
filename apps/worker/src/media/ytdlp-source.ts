import { spawn } from "node:child_process";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { resolveContentType, type Platform } from "../lib";
import { MediaError } from "./errors";
import type { AcquireLimits, AcquiredFile, VideoSource } from "./source";
import { buildYtDlpArgs, OUTPUT_BASENAME } from "./ytdlp-args";
import { parseYtDlpFailure } from "./ytdlp-errors";

export interface YtDlpRunResult {
  /** Null when the process was killed. */
  exitCode: number | null;
  /** Combined stdout + stderr (tail-capped). */
  output: string;
  timedOut: boolean;
}

/** Runs the binary with an argv (no shell) and a time limit. Rejects only if it can't be spawned. */
export type RunYtDlp = (binary: string, args: string[], options: { timeoutMs: number }) => Promise<YtDlpRunResult>;

/** Keep the diagnostic tail only: enough to classify, bounded in memory. */
const MAX_OUTPUT_CHARS = 64 * 1024;

/**
 * Environment handed to the child. Deliberately NOT process.env: the worker holds the database URL,
 * Gemini key, Blob token and QStash keys, none of which a downloader has any business seeing.
 */
function childEnv(): NodeJS.ProcessEnv {
  const keep = ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "SSL_CERT_FILE", "SSL_CERT_DIR"];
  const env: NodeJS.ProcessEnv = {};
  for (const key of keep) if (process.env[key] !== undefined) env[key] = process.env[key];
  return env;
}

/** Real runner: `spawn` with `shell: false`, own process group, SIGKILL of the whole group on timeout. */
export const spawnYtDlp: RunYtDlp = (binary, args, { timeoutMs }) =>
  new Promise((resolve, reject) => {
    const child = spawn(binary, args, {
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      env: childEnv(),
      detached: true, // own process group, so we can also kill ffmpeg children yt-dlp may start
    });

    let output = "";
    const collect = (chunk: Buffer) => {
      output = (output + chunk.toString("utf8")).slice(-MAX_OUTPUT_CHARS);
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    }, timeoutMs);

    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("close", (exitCode) => {
      clearTimeout(timer);
      resolve({ exitCode, output, timedOut });
    });
  });

/** `yt-dlp --version` → e.g. `2026.10.26`, or undefined when the binary is missing or answers oddly. */
export async function getYtDlpVersion(binary: string, run: RunYtDlp = spawnYtDlp): Promise<string | undefined> {
  try {
    const result = await run(binary, ["--version"], { timeoutMs: 30_000 });
    const version = result.output.trim().split(/\s+/)[0] ?? "";
    return result.exitCode === 0 && /^\d{4}\.\d{2}\.\d{2}/.test(version) ? version : undefined;
  } catch {
    return undefined;
  }
}

/** Opt-in `yt-dlp --update` at startup (best effort). Returns the version afterwards. */
export async function updateYtDlp(binary: string, run: RunYtDlp = spawnYtDlp): Promise<boolean> {
  try {
    const result = await run(binary, ["--update"], { timeoutMs: 120_000 });
    return result.exitCode === 0;
  } catch {
    return false;
  }
}

export interface NativeSourceDeps {
  /** Path or name of the yt-dlp binary. Default `yt-dlp` (on PATH). */
  binary?: string;
  /** Netscape cookies file (mounted secret). Never logged. */
  cookiesFile?: string | undefined;
  /** Proxy URL (may contain credentials). Never logged. */
  proxy?: string | undefined;
  run?: RunYtDlp;
}

/** yt-dlp exits 101 when `--max-downloads` was reached; with a file on disk that is still a success. */
const SUCCESS_EXIT_CODES: ReadonlySet<number | null> = new Set([0, 101]);

/**
 * The native source: a thin shell that spawns yt-dlp (arguments from the pure
 * `buildYtDlpArgs`), then turns its exit status, output and the file left in the work dir
 * into either an `AcquiredFile` or a classified `MediaError` (via the pure `parseYtDlpFailure`).
 */
export function createNativeSource(deps: NativeSourceDeps = {}): VideoSource & {
  version(): Promise<string | undefined>;
} {
  const binary = deps.binary ?? "yt-dlp";
  const run = deps.run ?? spawnYtDlp;
  let versionPromise: Promise<string | undefined> | undefined;
  const version = () => (versionPromise ??= getYtDlpVersion(binary, run));

  return {
    name: "native",
    version,
    async acquire(url: string, _platform: Platform, limits: AcquireLimits): Promise<AcquiredFile> {
      const args = buildYtDlpArgs({
        url,
        outputDir: limits.workDir,
        maxBytes: limits.maxBytes,
        cookiesFile: deps.cookiesFile,
        proxy: deps.proxy,
      });

      let result: YtDlpRunResult;
      try {
        result = await run(binary, args, { timeoutMs: limits.timeoutMs });
      } catch (cause) {
        // Not installed / not executable. Retryable: another source may work.
        throw new MediaError("download_failed", "We couldn't download this video. Please try again in a moment.", {
          cause: new Error(`could not start the video downloader (${(cause as NodeJS.ErrnoException)?.code ?? "unknown"})`),
        });
      }

      const file = SUCCESS_EXIT_CODES.has(result.exitCode) && !result.timedOut ? await findOutput(limits.workDir) : undefined;
      if (!file) {
        const failure = parseYtDlpFailure({ exitCode: result.exitCode, output: result.output, timedOut: result.timedOut });
        throw new MediaError(failure.code, failure.message, {
          // Category only: raw output can carry URLs, paths and credentials.
          cause: new Error(`yt-dlp failed: ${failure.category}${failure.hint ? ` (consider ${failure.hint})` : ""}`),
          terminal: failure.terminal,
        });
      }

      // Belt and braces: yt-dlp enforces the cap too, but formats with unknown sizes can slip past it.
      if (file.sizeBytes > limits.maxBytes) {
        throw new MediaError("video_too_large", "This video is too large to analyze (limit 40MB). Try a shorter clip.");
      }

      const downloaderVersion = await version();
      return {
        filePath: file.filePath,
        sizeBytes: file.sizeBytes,
        contentType: resolveContentType({}, file.filePath),
        ...(downloaderVersion && { downloaderVersion }),
      };
    },
  };
}

/** The finished `video.<ext>` in the work dir (not `.part`/`.ytdl` leftovers), or undefined. */
async function findOutput(dir: string): Promise<{ filePath: string; sizeBytes: number } | undefined> {
  const names = await readdir(dir).catch(() => [] as string[]);
  for (const name of names) {
    if (!name.startsWith(`${OUTPUT_BASENAME}.`) || /\.(part|ytdl|temp)$/i.test(name)) continue;
    const filePath = path.join(dir, name);
    const { size } = await stat(filePath);
    if (size > 0) return { filePath, sizeBytes: size };
  }
  return undefined;
}
