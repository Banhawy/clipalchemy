import { describe, expect, it } from "vitest";
import { JobRequestSchema } from "./job";
import {
  CustomCategoryInputSchema,
  PromptTemplateWriteSchema,
  CUSTOM_CATEGORY_DESCRIPTION_MAX,
  CUSTOM_CATEGORY_NAME_MAX,
  PROMPT_TEMPLATE_NAME_MAX,
  PROMPT_TEMPLATE_PROMPT_MAX,
} from "./custom-category";

describe("CustomCategoryInputSchema", () => {
  it("trims the name and keeps a trimmed description", () => {
    expect(CustomCategoryInputSchema.parse({ name: "  Gym tips ", description: " Workouts " })).toEqual({
      name: "Gym tips",
      description: "Workouts",
    });
  });

  it("treats a blank or missing description as absent", () => {
    expect(CustomCategoryInputSchema.parse({ name: "A", description: "   " }).description).toBeUndefined();
    expect(CustomCategoryInputSchema.parse({ name: "A" }).description).toBeUndefined();
  });

  it("rejects a missing, blank, or over-long name", () => {
    expect(CustomCategoryInputSchema.safeParse({}).success).toBe(false);
    expect(CustomCategoryInputSchema.safeParse({ name: "   " }).success).toBe(false);
    expect(CustomCategoryInputSchema.safeParse({ name: "x".repeat(CUSTOM_CATEGORY_NAME_MAX) }).success).toBe(true);
    expect(CustomCategoryInputSchema.safeParse({ name: "x".repeat(CUSTOM_CATEGORY_NAME_MAX + 1) }).success).toBe(false);
  });

  it("caps the description", () => {
    const at = "x".repeat(CUSTOM_CATEGORY_DESCRIPTION_MAX);
    expect(CustomCategoryInputSchema.safeParse({ name: "A", description: at }).success).toBe(true);
    expect(CustomCategoryInputSchema.safeParse({ name: "A", description: `${at}x` }).success).toBe(false);
  });

  it("reports the failing field in the issue path", () => {
    const r = CustomCategoryInputSchema.safeParse({ name: "", description: "x".repeat(501) });
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(r.error.issues.map((i) => i.path[0]).sort()).toEqual(["description", "name"]);
    }
  });
});

describe("PromptTemplateWriteSchema", () => {
  it("requires a name and a prompt, trimming both", () => {
    expect(PromptTemplateWriteSchema.parse({ name: " Recap ", prompt: "  Summarise.  " })).toEqual({
      name: "Recap",
      prompt: "Summarise.",
    });
    expect(PromptTemplateWriteSchema.safeParse({ prompt: "x" }).success).toBe(false);
    expect(PromptTemplateWriteSchema.safeParse({ name: "x" }).success).toBe(false);
    expect(PromptTemplateWriteSchema.safeParse({ name: " ", prompt: "x" }).success).toBe(false);
    expect(PromptTemplateWriteSchema.safeParse({ name: "x", prompt: "  " }).success).toBe(false);
  });

  it("enforces the name (80) and prompt (4000) limits", () => {
    const ok = { name: "n".repeat(PROMPT_TEMPLATE_NAME_MAX), prompt: "p".repeat(PROMPT_TEMPLATE_PROMPT_MAX) };
    expect(PromptTemplateWriteSchema.safeParse(ok).success).toBe(true);
    expect(PromptTemplateWriteSchema.safeParse({ ...ok, name: `${ok.name}n` }).success).toBe(false);
    expect(PromptTemplateWriteSchema.safeParse({ ...ok, prompt: `${ok.prompt}p` }).success).toBe(false);
  });

  it("does not tighten the job-side schema (JobRequest still accepts an unnamed template)", () => {
    const job = JobRequestSchema.safeParse({
      analysisId: "a1",
      videoUrl: "https://youtu.be/x",
      platform: "youtube",
      type: "custom",
      promptTemplate: { prompt: "x".repeat(PROMPT_TEMPLATE_PROMPT_MAX + 1) },
    });
    expect(job.success).toBe(true);
  });
});
