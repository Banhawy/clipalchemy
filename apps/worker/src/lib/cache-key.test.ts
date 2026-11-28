import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { analysisCacheKey } from "./cache-key";

describe("analysisCacheKey", () => {
  it("is the sha256 hex of `${url}:${prompt}`", () => {
    const expected = createHash("sha256").update("https://a.com/v:prompt").digest("hex");
    expect(analysisCacheKey("https://a.com/v", "prompt")).toBe(expected);
    expect(analysisCacheKey("https://a.com/v", "prompt")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("is stable for identical inputs", () => {
    expect(analysisCacheKey("https://a.com/v", "p")).toBe(analysisCacheKey("https://a.com/v", "p"));
  });

  it("differs when the url differs", () => {
    expect(analysisCacheKey("https://a.com/1", "p")).not.toBe(analysisCacheKey("https://a.com/2", "p"));
  });

  it("differs when the prompt differs (same video, new prompt = cache miss)", () => {
    expect(analysisCacheKey("https://a.com/v", "p1")).not.toBe(analysisCacheKey("https://a.com/v", "p2"));
  });
});
