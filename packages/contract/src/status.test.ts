import { describe, it, expect } from "vitest";
import {
  AnalysisStatusSchema,
  AnalysisTypeSchema,
  PlatformSchema,
} from "./index";

describe("enums", () => {
  it("status has the four lifecycle values", () => {
    expect(AnalysisStatusSchema.options).toEqual([
      "pending",
      "processing",
      "complete",
      "failed",
    ]);
    expect(AnalysisStatusSchema.safeParse("done").success).toBe(false);
  });

  it("analysis type has the four types", () => {
    expect(AnalysisTypeSchema.options).toEqual([
      "cooking",
      "face-masks",
      "diy",
      "custom",
    ]);
    expect(AnalysisTypeSchema.safeParse("DIY").success).toBe(false);
  });

  it("platform has the four platforms", () => {
    expect(PlatformSchema.options).toEqual([
      "instagram",
      "facebook",
      "youtube",
      "tiktok",
    ]);
    expect(PlatformSchema.safeParse("twitter").success).toBe(false);
  });
});
