import { describe, expect, it } from "vitest";
import { buildYtDlpArgs, DEFAULT_FORMAT_SELECTOR, SUPPORTED_EXTRACTORS } from "./ytdlp-args";

const base = { url: "https://www.tiktok.com/@a/video/1", outputDir: "/tmp/work", maxBytes: 40 * 1024 * 1024 };

/** Value that follows `flag`, or undefined. */
const valueOf = (args: string[], flag: string) => {
  const i = args.indexOf(flag);
  return i === -1 ? undefined : args[i + 1];
};

describe("buildYtDlpArgs", () => {
  it("passes the URL last, after an end-of-options marker", () => {
    const args = buildYtDlpArgs(base);
    expect(args.at(-1)).toBe(base.url);
    expect(args.at(-2)).toBe("--");
  });

  it("keeps a URL that begins with a dash from being read as a flag", () => {
    const args = buildYtDlpArgs({ ...base, url: "--exec=touch /tmp/pwned" });
    const marker = args.indexOf("--");
    expect(args.slice(marker)).toEqual(["--", "--exec=touch /tmp/pwned"]);
    // Nothing before the marker is the hostile string, and no --exec flag exists.
    expect(args.slice(0, marker).some((a) => a.includes("pwned"))).toBe(false);
    expect(args.slice(0, marker).some((a) => a.startsWith("--exec"))).toBe(false);
  });

  it("emits each user-controlled value as a single argv entry (no shell, no splitting)", () => {
    const url = "https://www.tiktok.com/@a/video/1?x=$(id);`id`&y=1 2";
    expect(buildYtDlpArgs({ ...base, url }).at(-1)).toBe(url);
  });

  it("disables playlists and stops after one file", () => {
    const args = buildYtDlpArgs(base);
    expect(args).toContain("--no-playlist");
    expect(valueOf(args, "--max-downloads")).toBe("1");
  });

  it("restricts extraction to the four supported platforms", () => {
    const args = buildYtDlpArgs(base);
    const ies = valueOf(args, "--use-extractors");
    expect(ies).toBe(SUPPORTED_EXTRACTORS.join(","));
    // Never the generic extractor, "all", or "default" (which includes generic).
    expect(ies).not.toMatch(/generic|all|default/i);
    // Every entry is an anchored regex so e.g. `tiktok:user` / `youtube:tab` can't sneak in.
    for (const entry of SUPPORTED_EXTRACTORS) expect(entry).toMatch(/^\^.+\$$/);
  });

  it("applies the size cap in bytes and a small, widely compatible format preference", () => {
    const args = buildYtDlpArgs(base);
    expect(valueOf(args, "--max-filesize")).toBe(String(base.maxBytes));
    const format = valueOf(args, "-f");
    expect(format).toBe(DEFAULT_FORMAT_SELECTOR);
    expect(format).toContain("ext=mp4");
  });

  it("never reads config files, updates itself, or loads plugins", () => {
    const args = buildYtDlpArgs(base);
    expect(args).toContain("--ignore-config");
    expect(args).toContain("--no-update");
    expect(args).toContain("--no-plugin-dirs");
    expect(args).not.toContain("--update");
    expect(args).not.toContain("-U");
  });

  it("enables the node JS runtime for YouTube extraction", () => {
    const args = buildYtDlpArgs(base);
    expect(valueOf(args, "--js-runtimes")).toBe("node");
  });

  it("writes into the caller's directory with a fixed base name", () => {
    expect(valueOf(buildYtDlpArgs(base), "-o")).toBe("/tmp/work/video.%(ext)s");
  });

  it("refuses an output directory that would be read as an output template", () => {
    expect(() => buildYtDlpArgs({ ...base, outputDir: "/tmp/%(title)s" })).toThrow();
  });

  it("omits cookies and proxy by default", () => {
    const args = buildYtDlpArgs(base);
    expect(args).not.toContain("--cookies");
    expect(args).not.toContain("--proxy");
  });

  it("includes cookies and proxy only when configured", () => {
    const args = buildYtDlpArgs({ ...base, cookiesFile: "/run/secrets/cookies.txt", proxy: "http://p:8080" });
    expect(valueOf(args, "--cookies")).toBe("/run/secrets/cookies.txt");
    expect(valueOf(args, "--proxy")).toBe("http://p:8080");
  });

  it("treats empty cookie/proxy strings as not configured", () => {
    const args = buildYtDlpArgs({ ...base, cookiesFile: "", proxy: "" });
    expect(args).not.toContain("--cookies");
    expect(args).not.toContain("--proxy");
  });

  it("is deterministic and does not mutate its input", () => {
    const input = { ...base, cookiesFile: "/c.txt", proxy: "socks5://x:1" };
    const snapshot = structuredClone(input);
    expect(buildYtDlpArgs(input)).toEqual(buildYtDlpArgs(input));
    expect(input).toEqual(snapshot);
  });
});
