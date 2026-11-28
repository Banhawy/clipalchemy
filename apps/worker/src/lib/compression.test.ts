import { describe, it, expect } from "vitest";
import {
  planCompression,
  GEMINI_INLINE_LIMIT_BYTES,
  MAX_DOWNLOAD_BYTES,
} from "./compression";

describe("compression constants", () => {
  it("matches the old pipeline limits", () => {
    expect(GEMINI_INLINE_LIMIT_BYTES).toBe(20 * 1024 * 1024);
    expect(MAX_DOWNLOAD_BYTES).toBe(40 * 1024 * 1024);
  });
});

describe("planCompression", () => {
  it("returns null under the limit", () => {
    expect(planCompression(0)).toBeNull();
    expect(planCompression(5 * 1024 * 1024)).toBeNull();
  });

  it("returns null at exactly the limit", () => {
    expect(planCompression(GEMINI_INLINE_LIMIT_BYTES)).toBeNull();
  });

  it("returns a plan one byte over the limit", () => {
    expect(planCompression(GEMINI_INLINE_LIMIT_BYTES + 1)).toEqual({
      targetBytes: Math.floor(GEMINI_INLINE_LIMIT_BYTES * 0.9),
      videoCodec: "libx264",
      audioCodec: "aac",
      height: 480,
      fps: 24,
      crf: 28,
    });
  });

  it("plans for the max download size, targeting below the limit", () => {
    const plan = planCompression(MAX_DOWNLOAD_BYTES);
    expect(plan).not.toBeNull();
    expect(plan!.targetBytes).toBeLessThan(GEMINI_INLINE_LIMIT_BYTES);
  });

  it("throws RangeError for nonsense input", () => {
    for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => planCompression(bad)).toThrow(RangeError);
    }
  });
});
