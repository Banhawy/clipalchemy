import { spawnSync } from "node:child_process";
import { readdir } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { buildYtDlpArgs } from "./ytdlp-args";
import { parseYtDlpFailure } from "./ytdlp-errors";
import { getYtDlpVersion, spawnYtDlp } from "./ytdlp-source";
import { useTmpDir } from "./test-utils";

/**
 * Optional checks against the REAL yt-dlp binary. Skipped when it is absent (CI), like the
 * real-ffmpeg test. Point `YTDLP_PATH` at a binary to run them. They need no network: every URL
 * used here is rejected before any request is made.
 */
const binary = process.env.YTDLP_PATH || "yt-dlp";
const haveYtDlp = spawnSync(binary, ["--version"], { stdio: "ignore", timeout: 60_000 }).status === 0;

describe.skipIf(!haveYtDlp)("native downloader with the real yt-dlp binary", () => {
  const tmp = useTmpDir();
  const TIMEOUT = 90_000; // a cold PyInstaller start can take 10s+

  const attempt = async (url: string) => {
    const args = buildYtDlpArgs({ url, outputDir: tmp.dir, maxBytes: 40 * 1024 * 1024 });
    const result = await spawnYtDlp(binary, args, { timeoutMs: 60_000 });
    return { result, failure: parseYtDlpFailure({ exitCode: result.exitCode, output: result.output, timedOut: result.timedOut }) };
  };

  it("reports a date-style version", async () => {
    expect(await getYtDlpVersion(binary)).toMatch(/^\d{4}\.\d{2}\.\d{2}/);
  }, TIMEOUT);

  it("accepts the argument list (no 'no such option') and refuses link shapes outside the allowlist", async () => {
    const { result, failure } = await attempt("https://example.com/not-a-supported-platform.mp4");
    // argparse usage errors read `yt-dlp: error: ...` / `no such option` / `usage:`; a plain `ERROR:` is a runtime failure.
    expect(result.output).not.toMatch(/no such option|unrecognized arguments|usage: yt-dlp|yt-dlp: error/i);
    expect(failure.category).toBe("no_extractor");
    expect(failure.terminal).toBe(false);
    expect(await readdir(tmp.dir)).toEqual([]);
  }, TIMEOUT);

  it("does not let a dash-leading URL be read as an option", async () => {
    const { failure } = await attempt("--exec=touch pwned");
    expect(failure.category).toBe("no_extractor");
    expect(await readdir(tmp.dir)).toEqual([]);
  }, TIMEOUT);

  it("rejects profile and playlist pages of supported platforms (anchored extractor allowlist)", async () => {
    for (const url of ["https://www.tiktok.com/@someuser", "https://www.youtube.com/playlist?list=PLabc"]) {
      expect((await attempt(url)).failure.category, url).toBe("no_extractor");
    }
  }, TIMEOUT * 2);
});
