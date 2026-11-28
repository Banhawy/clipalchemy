import { describe, expect, it } from "vitest";
import { planYoutubeDirect, shouldFallBackFromDirect } from "./youtube-direct";

const ID = "dQw4w9WgXcQ";
const CANONICAL = `https://www.youtube.com/watch?v=${ID}`;
const on = { platform: "youtube" as const, enabled: true };

describe("planYoutubeDirect", () => {
  it("plans a single public video for every plain video URL shape, with a canonical URL", () => {
    const urls = [
      `https://www.youtube.com/watch?v=${ID}`,
      `https://youtube.com/watch?v=${ID}`,
      `https://m.youtube.com/watch?v=${ID}`,
      `http://www.youtube.com/watch?v=${ID}`,
      `https://www.youtube.com/watch?v=${ID}&t=42s`,
      `https://www.youtube.com/watch?v=${ID}&list=PLabc&index=3`,
      `https://www.youtube.com/watch?feature=share&v=${ID}`,
      `https://youtu.be/${ID}`,
      `https://youtu.be/${ID}?si=abcdef&t=10`,
      `https://www.youtube.com/shorts/${ID}`,
      `https://www.youtube.com/shorts/${ID}?feature=share`,
      `https://WWW.YouTube.COM./watch?v=${ID}`,
    ];
    for (const url of urls) {
      const plan = planYoutubeDirect(url, on);
      expect(plan, url).not.toBeNull();
      expect(plan).toMatchObject({ kind: "youtube-direct", url: CANONICAL, videoId: ID });
    }
  });

  it("derives a public thumbnail URL from the video id", () => {
    expect(planYoutubeDirect(CANONICAL, on)?.thumbnailUrl).toBe(`https://i.ytimg.com/vi/${ID}/hqdefault.jpg`);
  });

  it("returns no plan when the feature is disabled", () => {
    expect(planYoutubeDirect(CANONICAL, { ...on, enabled: false })).toBeNull();
  });

  it("returns no plan for other platforms, even with a YouTube-looking URL", () => {
    for (const platform of ["tiktok", "instagram", "facebook"] as const) {
      expect(planYoutubeDirect(CANONICAL, { platform, enabled: true })).toBeNull();
    }
  });

  it("returns no plan for playlists, channels, handles, live, clips, embeds and bare pages", () => {
    const urls = [
      "https://www.youtube.com/playlist?list=PLabc",
      "https://www.youtube.com/@somechannel",
      "https://www.youtube.com/@somechannel/videos",
      "https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv",
      "https://www.youtube.com/c/SomeChannel",
      "https://www.youtube.com/user/someone",
      `https://www.youtube.com/live/${ID}`,
      `https://www.youtube.com/clip/Ugkxabc`,
      `https://www.youtube.com/embed/${ID}`,
      "https://www.youtube.com/",
      "https://www.youtube.com/watch",
      "https://www.youtube.com/results?search_query=pasta",
      "https://youtu.be/",
      `https://youtu.be/${ID}/extra`,
    ];
    for (const url of urls) expect(planYoutubeDirect(url, on), url).toBeNull();
  });

  it("returns no plan for malformed ids and ambiguous queries", () => {
    const urls = [
      "https://www.youtube.com/watch?v=short",
      `https://www.youtube.com/watch?v=${ID}extra`,
      "https://www.youtube.com/watch?v=",
      `https://www.youtube.com/watch?v=${ID}&v=aaaaaaaaaaa`,
      `https://www.youtube.com/watch?v=${ID.slice(0, 10)}!`,
      `https://www.youtube.com/shorts/${ID}x`,
    ];
    for (const url of urls) expect(planYoutubeDirect(url, on), url).toBeNull();
  });

  it("returns no plan for lookalike hosts, credentials, ports, schemes and garbage", () => {
    const urls = [
      `https://youtube.com.evil.com/watch?v=${ID}`,
      `https://evil.com/watch?v=${ID}&u=youtube.com`,
      `https://notyoutube.com/watch?v=${ID}`,
      `https://user:pass@www.youtube.com/watch?v=${ID}`,
      `https://www.youtube.com:8443/watch?v=${ID}`,
      `ftp://www.youtube.com/watch?v=${ID}`,
      `javascript:alert(1)//youtube.com/watch?v=${ID}`,
      "not a url",
      "",
    ];
    for (const url of urls) expect(planYoutubeDirect(url, on), url).toBeNull();
  });

  it("never throws", () => {
    for (const url of ["", "::::", "https://", "http://[", "\u0000", "https://www.youtube.com/watch?v=%E0%A4%A"]) {
      expect(() => planYoutubeDirect(url, on)).not.toThrow();
    }
  });

  it("only ever emits the canonical URL, never user-controlled query text", () => {
    const plan = planYoutubeDirect(`https://youtu.be/${ID}?x=<script>&y=${"a".repeat(500)}`, on);
    expect(plan?.url).toBe(CANONICAL);
  });
});

describe("shouldFallBackFromDirect", () => {
  it("falls back when Gemini rejects the URL or answers badly", () => {
    expect(shouldFallBackFromDirect({ code: "model_error" })).toBe(true);
    expect(shouldFallBackFromDirect({ code: "invalid_model_response" })).toBe(true);
  });

  it("falls back on an unexpected error", () => {
    expect(shouldFallBackFromDirect(new Error("boom"))).toBe(true);
    expect(shouldFallBackFromDirect(undefined)).toBe(true);
  });

  it("does not fall back after a timeout (the job budget is already spent)", () => {
    expect(shouldFallBackFromDirect({ code: "timeout" })).toBe(false);
  });
});
