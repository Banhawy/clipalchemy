import { describe, it, expect } from "vitest";
import { ZodError } from "zod";
import {
  DEFAULT_CUSTOM_PROMPT,
  JobSuccessSchema,
  buildJobSuccess,
  resolveAnalysisConfig,
  type AnalysisType,
  type SupportedAnalysisConfig,
} from "./index";

function supported(config: ReturnType<typeof resolveAnalysisConfig>) {
  if (!config.supported) throw new Error("expected a supported config");
  return config satisfies SupportedAnalysisConfig;
}

describe("resolveAnalysisConfig", () => {
  it("cooking", () => {
    const c = supported(resolveAnalysisConfig("cooking"));
    expect(c.prompt).toBe(
      "In markdown, Write a detailed recipe and cooking instructions in this video",
    );
    expect(c.systemInstruction).toContain("expert cooking video analyzer");
    expect(c.responseSchema.required).toEqual(["output", "title", "ingredients"]);
    expect(Object.keys(c.responseSchema.properties ?? {})).toEqual([
      "output",
      "title",
      "ingredients",
    ]);
    expect(c.responseSchema.properties?.ingredients?.type).toBe("array");
  });

  it("face-masks", () => {
    const c = supported(resolveAnalysisConfig("face-masks"));
    expect(c.prompt).toContain("ingredients");
    expect(c.prompt).toContain("how to apply");
    expect(c.systemInstruction).toContain("expert face mask video analyzer");
    expect(c.responseSchema.required).toEqual(["output", "title", "ingredients"]);
  });

  it("custom uses the Prompt Template's prompt", () => {
    const c = supported(
      resolveAnalysisConfig("custom", { prompt: "List every exercise shown" }),
    );
    expect(c.prompt).toBe("List every exercise shown");
    expect(c.systemInstruction).toContain("based on the user's prompt");
    expect(c.responseSchema.required).toEqual([
      "output",
      "title",
      "transcriptEnglish",
    ]);
    expect(c.responseSchema.properties).toHaveProperty("transcriptOtherLanguage");
  });

  it('custom defaults to "Describe this video" without a template', () => {
    expect(DEFAULT_CUSTOM_PROMPT).toBe("Describe this video");
    expect(supported(resolveAnalysisConfig("custom")).prompt).toBe(
      "Describe this video",
    );
    expect(supported(resolveAnalysisConfig("custom", null)).prompt).toBe(
      "Describe this video",
    );
    expect(supported(resolveAnalysisConfig("custom", { prompt: "  " })).prompt).toBe(
      "Describe this video",
    );
  });

  it("ignores a prompt template for built-in types", () => {
    const withTemplate = resolveAnalysisConfig("cooking", { prompt: "ignored" });
    expect(withTemplate).toEqual(resolveAnalysisConfig("cooking"));
  });

  it("diy does not throw and is flagged unsupported", () => {
    let config!: ReturnType<typeof resolveAnalysisConfig>;
    expect(() => {
      config = resolveAnalysisConfig("diy");
    }).not.toThrow();
    expect(config.supported).toBe(false);
    if (!config.supported) expect(config.reason).toMatch(/diy/);
  });

  it("unknown type fails Zod validation instead of falling through", () => {
    expect(() => resolveAnalysisConfig("gardening" as AnalysisType)).toThrow(
      ZodError,
    );
    expect(() => resolveAnalysisConfig(undefined as unknown as AnalysisType)).toThrow(
      ZodError,
    );
  });

  it("returns JSON-serialisable plain objects (no Zod instances)", () => {
    for (const type of ["cooking", "face-masks", "custom"] as const) {
      const c = supported(resolveAnalysisConfig(type));
      expect(JSON.parse(JSON.stringify(c.responseSchema))).toEqual(
        c.responseSchema,
      );
      expect(Object.getPrototypeOf(c.responseSchema)).toBe(Object.prototype);
    }
  });

  it("returns a fresh response schema each call", () => {
    const a = supported(resolveAnalysisConfig("cooking"));
    a.responseSchema.required?.push("mutated");
    const b = supported(resolveAnalysisConfig("cooking"));
    expect(b.responseSchema.required).not.toContain("mutated");
  });

  it("every required response-schema field is a field of a JobSuccess", () => {
    const shape = Object.keys(JobSuccessSchema.shape);
    for (const type of ["cooking", "face-masks", "custom"] as const) {
      const c = supported(resolveAnalysisConfig(type));
      for (const key of c.responseSchema.required ?? []) {
        expect(shape).toContain(key);
      }
    }
    expect(buildJobSuccess().output).toBeTruthy();
  });
});
