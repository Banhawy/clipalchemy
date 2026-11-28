import { describe, expect, it } from "vitest";
import { StartAnalysisInputSchema } from "./start-analysis";

describe("StartAnalysisInputSchema", () => {
  it("accepts a minimal input and trims the url", () => {
    const r = StartAnalysisInputSchema.parse({ url: "  https://youtu.be/x  ", type: "cooking" });
    expect(r).toEqual({ url: "https://youtu.be/x", type: "cooking" });
  });

  it("treats blank optional ids as absent", () => {
    const r = StartAnalysisInputSchema.parse({
      url: "https://youtu.be/x",
      type: "custom",
      customCategoryId: "",
      promptTemplateId: "  ",
    });
    expect(r.customCategoryId).toBeUndefined();
    expect(r.promptTemplateId).toBeUndefined();
  });

  it("keeps provided ids", () => {
    const r = StartAnalysisInputSchema.parse({
      url: "https://youtu.be/x",
      type: "custom",
      customCategoryId: "cat1",
      promptTemplateId: "tpl1",
    });
    expect(r).toMatchObject({ customCategoryId: "cat1", promptTemplateId: "tpl1" });
  });

  it("rejects missing/invalid url and unknown type", () => {
    expect(StartAnalysisInputSchema.safeParse({ type: "cooking" }).success).toBe(false);
    expect(StartAnalysisInputSchema.safeParse({ url: "", type: "cooking" }).success).toBe(false);
    expect(StartAnalysisInputSchema.safeParse({ url: "nope", type: "cooking" }).success).toBe(false);
    expect(
      StartAnalysisInputSchema.safeParse({ url: "https://youtu.be/x", type: "bogus" }).success,
    ).toBe(false);
  });
});
