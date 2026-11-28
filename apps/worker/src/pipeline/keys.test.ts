import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { analysisCacheKey } from "../lib";
import { blobKeys } from "./keys";

const URL_ = "https://www.instagram.com/reel/abc/";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

describe("blobKeys", () => {
  it("uses the documented deterministic schemes", () => {
    expect(blobKeys.video(URL_)).toBe(`videos/${sha(URL_)}.mp4`);
    expect(blobKeys.thumbnail(URL_)).toBe(`thumbnails/${sha(URL_)}.jpg`);
    expect(blobKeys.analysisCache(URL_, "p")).toBe(`analysis_cache/${analysisCacheKey(URL_, "p")}.json`);
  });

  it("is stable across calls and distinct across inputs", () => {
    expect(blobKeys.video(URL_)).toBe(blobKeys.video(URL_));
    expect(blobKeys.video(URL_)).not.toBe(blobKeys.video(URL_ + "x"));
    expect(blobKeys.analysisCache(URL_, "a")).not.toBe(blobKeys.analysisCache(URL_, "b"));
  });

  it("keeps video and thumbnail in different namespaces for the same source", () => {
    expect(blobKeys.video(URL_)).not.toBe(blobKeys.thumbnail(URL_));
  });
});
