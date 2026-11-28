import { describe, expect, it } from "vitest";
import { AnalysisTypeSchema, PlatformSchema } from "@clipalchemy/contract";
import {
  BUILT_IN_CATEGORIES,
  SUPPORTED_PLATFORMS,
  analysisTypeLabel,
  categoryHrefForType,
  getBuiltInCategory,
  getSubmittableCategory,
  platformLabel,
} from "./categories";

describe("BUILT_IN_CATEGORIES", () => {
  it("lists Cooking, Face Masks and DIY in order", () => {
    expect(BUILT_IN_CATEGORIES.map((c) => c.title)).toEqual(["Cooking", "Face Masks", "DIY"]);
  });

  it("has unique slugs and valid Analysis Types, never `custom`", () => {
    const slugs = BUILT_IN_CATEGORIES.map((c) => c.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const c of BUILT_IN_CATEGORIES) {
      expect(AnalysisTypeSchema.safeParse(c.analysisType).success).toBe(true);
      expect(c.analysisType).not.toBe("custom");
    }
  });

  it("only DIY is unavailable", () => {
    expect(BUILT_IN_CATEGORIES.filter((c) => !c.available).map((c) => c.slug)).toEqual(["diy"]);
  });
});

describe("lookups", () => {
  it("getBuiltInCategory finds known slugs only", () => {
    expect(getBuiltInCategory("cooking")?.analysisType).toBe("cooking");
    expect(getBuiltInCategory("diy")?.available).toBe(false);
    expect(getBuiltInCategory("nope")).toBeUndefined();
  });

  it("getSubmittableCategory excludes Coming Soon and unknown", () => {
    expect(getSubmittableCategory("face-masks")?.slug).toBe("face-masks");
    expect(getSubmittableCategory("diy")).toBeUndefined();
    expect(getSubmittableCategory("nope")).toBeUndefined();
  });

  it("categoryHrefForType links back to the form, else the Categories page", () => {
    expect(categoryHrefForType("cooking")).toBe("/categories/cooking");
    expect(categoryHrefForType("face-masks")).toBe("/categories/face-masks");
    expect(categoryHrefForType("diy")).toBe("/categories");
    expect(categoryHrefForType("custom")).toBe("/categories");
  });
});

describe("labels", () => {
  it("labels Analysis Types and falls back to the raw value", () => {
    expect(analysisTypeLabel("face-masks")).toBe("Face Masks");
    expect(analysisTypeLabel("custom")).toBe("Custom");
    expect(analysisTypeLabel("weird")).toBe("weird");
  });

  it("covers every contract platform", () => {
    expect(SUPPORTED_PLATFORMS.map((p) => p.id).sort()).toEqual([...PlatformSchema.options].sort());
    expect(platformLabel("tiktok")).toBe("TikTok");
    expect(platformLabel("vimeo")).toBe("vimeo");
  });
});
