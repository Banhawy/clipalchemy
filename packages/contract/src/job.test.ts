import { describe, it, expect } from "vitest";
import {
  JobRequestSchema,
  JobResultSchema,
  buildJobFailure,
  buildJobRequest,
  buildJobSuccess,
} from "./index";

describe("JobRequestSchema", () => {
  it("accepts a built-in job without a prompt template", () => {
    const job = buildJobRequest();
    expect(JobRequestSchema.parse(job)).toEqual(job);
  });

  it("accepts a custom job with a prompt template", () => {
    const job = buildJobRequest({
      type: "custom",
      promptTemplate: { name: "Gym", prompt: "List the exercises" },
    });
    expect(JobRequestSchema.parse(job)).toEqual(job);
  });

  it("accepts a prompt template without a name", () => {
    const job = buildJobRequest({
      type: "custom",
      promptTemplate: { prompt: "Summarise" },
    });
    expect(JobRequestSchema.safeParse(job).success).toBe(true);
  });

  it("rejects a bad video URL", () => {
    expect(
      JobRequestSchema.safeParse(buildJobRequest({ videoUrl: "not a url" }))
        .success,
    ).toBe(false);
  });

  it("rejects custom without a prompt template", () => {
    const result = JobRequestSchema.safeParse(buildJobRequest({ type: "custom" }));
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["promptTemplate"]);
    }
  });

  it("rejects custom with an empty/blank prompt", () => {
    const result = JobRequestSchema.safeParse(
      buildJobRequest({ type: "custom", promptTemplate: { prompt: "   " } }),
    );
    expect(result.success).toBe(false);
  });

  it("rejects an unknown type", () => {
    expect(
      JobRequestSchema.safeParse({ ...buildJobRequest(), type: "gardening" })
        .success,
    ).toBe(false);
  });

  it("rejects an unknown platform and missing analysisId", () => {
    expect(
      JobRequestSchema.safeParse({ ...buildJobRequest(), platform: "x" }).success,
    ).toBe(false);
    const rest: Record<string, unknown> = { ...buildJobRequest() };
    delete rest.analysisId;
    expect(JobRequestSchema.safeParse(rest).success).toBe(false);
  });
});

describe("JobResultSchema", () => {
  it("parses a cooking success", () => {
    const result = buildJobSuccess();
    expect(JobResultSchema.parse(result)).toEqual(result);
  });

  it("parses a custom success with transcripts and cached metadata", () => {
    const result = buildJobSuccess({
      ingredients: undefined,
      transcriptEnglish: "Hello",
      transcriptOtherLanguage: "Hola",
      metadata: {
        cached: true,
        model: "gemini-2.5-flash-lite",
        processedAt: "2026-01-02T00:00:00.000Z",
        cachedAt: "2026-01-01T00:00:00.000Z",
      },
    });
    const parsed = JobResultSchema.parse(result);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.metadata.cached).toBe(true);
  });

  it("parses a minimal success (no thumbnail/video/type-specific fields)", () => {
    const result = buildJobSuccess({
      thumbnailUrl: undefined,
      videoUrl: undefined,
      ingredients: undefined,
    });
    expect(JobResultSchema.safeParse(result).success).toBe(true);
  });

  it("parses a failure with and without a code", () => {
    expect(JobResultSchema.parse(buildJobFailure()).success).toBe(false);
    expect(
      JobResultSchema.safeParse(buildJobFailure({ code: undefined })).success,
    ).toBe(true);
  });

  it("accepts the platform_blocked and video_unavailable failure codes", () => {
    for (const code of ["platform_blocked", "video_unavailable"] as const) {
      expect(JobResultSchema.safeParse(buildJobFailure({ code })).success).toBe(true);
    }
  });

  it("accepts the acquisition source and downloader version in success metadata", () => {
    const base = buildJobSuccess();
    for (const source of ["native", "importly", "apihut", "gemini-direct"] as const) {
      const result = { ...base, metadata: { ...base.metadata, source, downloaderVersion: "2026.10.26" } };
      expect(JobResultSchema.safeParse(result).success).toBe(true);
    }
    const bad = { ...base, metadata: { ...base.metadata, source: "carrier-pigeon" } };
    expect(JobResultSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a failure with an unknown code or empty reason", () => {
    expect(
      JobResultSchema.safeParse({ ...buildJobFailure(), code: "nope" }).success,
    ).toBe(false);
    expect(
      JobResultSchema.safeParse(buildJobFailure({ reason: "" })).success,
    ).toBe(false);
  });

  it("rejects a success missing the Output or metadata", () => {
    const noOutput: Record<string, unknown> = { ...buildJobSuccess() };
    delete noOutput.output;
    expect(JobResultSchema.safeParse(noOutput).success).toBe(false);
    const noMeta: Record<string, unknown> = { ...buildJobSuccess() };
    delete noMeta.metadata;
    expect(JobResultSchema.safeParse(noMeta).success).toBe(false);
  });

  it("rejects a payload that isn't discriminated", () => {
    expect(JobResultSchema.safeParse({ title: "x" }).success).toBe(false);
  });
});
