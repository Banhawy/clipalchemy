import { describe, it, expect } from "vitest";
import { detectPlatform } from "./platform";

describe("detectPlatform", () => {
  it.each([
    ["https://www.instagram.com/reel/abc123/", "instagram"],
    ["https://instagram.com/reel/abc123/", "instagram"],
    ["https://www.facebook.com/watch?v=1", "facebook"],
    ["https://m.facebook.com/reel/1", "facebook"],
    ["https://fb.watch/abc/", "facebook"],
    ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "youtube"],
    ["https://m.youtube.com/watch?v=x", "youtube"],
    ["https://youtu.be/dQw4w9WgXcQ", "youtube"],
    ["https://www.youtube.com/shorts/abc", "youtube"],
    ["https://www.tiktok.com/@user/video/1", "tiktok"],
    ["https://vm.tiktok.com/ZMabc/", "tiktok"],
    ["HTTPS://WWW.TIKTOK.COM/@u/video/1", "tiktok"],
  ])("detects %s as %s", (url, platform) => {
    expect(detectPlatform(url)).toBe(platform);
  });

  it("returns null for unsupported hosts", () => {
    expect(detectPlatform("https://vimeo.com/123")).toBeNull();
    expect(detectPlatform("https://example.com/video.mp4")).toBeNull();
  });

  it("returns null for garbage and empty input without throwing", () => {
    for (const bad of ["", "not a url", "://", "instagram.com/reel/x", "http://"]) {
      expect(detectPlatform(bad)).toBeNull();
    }
  });

  it("returns null for non-http(s) schemes", () => {
    expect(detectPlatform("ftp://instagram.com/reel/x")).toBeNull();
    expect(detectPlatform("javascript:alert('instagram.com')")).toBeNull();
    expect(detectPlatform("file:///instagram.com")).toBeNull();
  });

  it("is not fooled by host spoofing", () => {
    expect(detectPlatform("https://evil.com/?u=instagram.com")).toBeNull();
    expect(detectPlatform("https://evil.com/youtube.com/watch")).toBeNull();
    expect(detectPlatform("https://instagram.com.evil.com/")).toBeNull();
    expect(detectPlatform("https://notinstagram.com/")).toBeNull();
    expect(detectPlatform("https://evil.com/#tiktok.com")).toBeNull();
    expect(detectPlatform("https://instagram.com@evil.com/")).toBeNull();
  });
});
