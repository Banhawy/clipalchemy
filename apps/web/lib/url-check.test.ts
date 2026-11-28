import { describe, expect, it } from "vitest";
import { UNSUPPORTED_PLATFORM_MESSAGE as SERVER_MESSAGE } from "./start-analysis";
import {
  EMPTY_URL_MESSAGE,
  INVALID_URL_MESSAGE,
  UNSUPPORTED_PLATFORM_MESSAGE,
  checkVideoUrl,
} from "./url-check";

describe("checkVideoUrl", () => {
  it("accepts supported platforms and reports which", () => {
    expect(checkVideoUrl("https://www.instagram.com/reel/abc/")).toEqual({
      ok: true,
      platform: "instagram",
    });
    expect(checkVideoUrl("  https://youtu.be/xyz  ")).toEqual({ ok: true, platform: "youtube" });
    expect(checkVideoUrl("https://vm.tiktok.com/abc")).toEqual({ ok: true, platform: "tiktok" });
    expect(checkVideoUrl("https://fb.watch/abc")).toEqual({ ok: true, platform: "facebook" });
  });

  it("rejects blank input", () => {
    expect(checkVideoUrl("")).toEqual({ ok: false, message: EMPTY_URL_MESSAGE });
    expect(checkVideoUrl("   ")).toEqual({ ok: false, message: EMPTY_URL_MESSAGE });
  });

  it("rejects things that are not URLs", () => {
    expect(checkVideoUrl("not a url")).toEqual({ ok: false, message: INVALID_URL_MESSAGE });
  });

  it("rejects unsupported platforms and lookalike hosts", () => {
    for (const url of [
      "https://vimeo.com/123",
      "https://instagram.com.evil.com/x",
      "ftp://instagram.com/x",
    ]) {
      expect(checkVideoUrl(url)).toEqual({ ok: false, message: UNSUPPORTED_PLATFORM_MESSAGE });
    }
  });

  it("uses the same unsupported-platform wording as the server", () => {
    expect(UNSUPPORTED_PLATFORM_MESSAGE).toBe(SERVER_MESSAGE);
  });
});
