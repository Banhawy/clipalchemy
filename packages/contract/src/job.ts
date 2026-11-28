import { z } from "zod";
import { AnalysisTypeSchema, PlatformSchema } from "./status";

/**
 * The selected Prompt Template of a Custom Category, resolved by web before
 * enqueueing (the worker has no access to ownership checks / Custom Categories).
 */
export const PromptTemplateInputSchema = z.object({
  name: z.string().optional(),
  prompt: z.string().trim().min(1, "Prompt Template prompt must not be empty"),
});
export type PromptTemplateInput = z.infer<typeof PromptTemplateInputSchema>;

/**
 * What web sends through the queue. Carries *inputs*; the worker (not web)
 * calls `resolveAnalysisConfig` to turn them into prompt / system instruction /
 * response schema.
 */
export const JobRequestSchema = z
  .object({
    analysisId: z.string().min(1),
    videoUrl: z.string().url(),
    platform: PlatformSchema,
    type: AnalysisTypeSchema,
    /** Required when `type === "custom"`; ignored for built-in types. */
    promptTemplate: PromptTemplateInputSchema.optional(),
  })
  .superRefine((job, ctx) => {
    if (job.type === "custom" && !job.promptTemplate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["promptTemplate"],
        message: 'promptTemplate is required when type is "custom"',
      });
    }
  });
export type JobRequest = z.infer<typeof JobRequestSchema>;

/** A single ingredient (cooking / face-masks). */
export const IngredientSchema = z.object({
  name: z.string(),
  quantity: z.string(),
  unit: z.string(),
});
export type Ingredient = z.infer<typeof IngredientSchema>;

/** Machine-readable failure categories (derived from the old Processor's error paths). */
export const JobFailureCodeSchema = z.enum([
  "unsupported_platform",
  "unsupported_type",
  "scrape_failed",
  "download_failed",
  /** The platform refused automated access (bot check, rate limit, login wall). Retrying later may work. */
  "platform_blocked",
  /** Private, removed, or region/age-restricted. Retrying will not help; check the link. */
  "video_unavailable",
  "video_too_large",
  "compression_failed",
  "model_error",
  "invalid_model_response",
  "upload_failed",
  "timeout",
  "unknown",
]);
export type JobFailureCode = z.infer<typeof JobFailureCodeSchema>;

/** Which acquisition path produced the video the Output was generated from. */
export const VideoSourceNameSchema = z.enum(["native", "importly", "apihut", "gemini-direct"]);
export type VideoSourceName = z.infer<typeof VideoSourceNameSchema>;

export const JobResultMetadataSchema = z.object({
  /** True when the Output was served from the analysis cache. */
  cached: z.boolean(),
  /** Model that produced the Output, e.g. `gemini-2.5-flash-lite`. */
  model: z.string(),
  mimeType: z.string().optional(),
  /** ISO-8601 timestamp of when the Output was produced. */
  processedAt: z.string().datetime(),
  /** ISO-8601 timestamp of when a cached Output was originally produced. */
  cachedAt: z.string().datetime().optional(),
  /** Wall-clock time the worker spent on the job. */
  durationMs: z.number().nonnegative().optional(),
  /** Acquisition path for a freshly processed Output (absent on cache hits). */
  source: VideoSourceNameSchema.optional(),
  /** Downloader version, when `source` is `native`. */
  downloaderVersion: z.string().optional(),
  compression: z
    .object({
      wasCompressed: z.boolean(),
      originalSizeMb: z.number().nonnegative(),
      finalSizeMb: z.number().nonnegative(),
      compressionRatio: z.number().positive(),
    })
    .optional(),
});
export type JobResultMetadata = z.infer<typeof JobResultMetadataSchema>;

export const JobSuccessSchema = z.object({
  success: z.literal(true),
  analysisId: z.string().min(1),
  title: z.string().min(1),
  /** The markdown Output. */
  output: z.string().min(1),
  thumbnailUrl: z.string().url().optional(),
  /** Public URL of the stored (possibly compressed) video. */
  videoUrl: z.string().url().optional(),
  /** cooking / face-masks only. */
  ingredients: z.array(IngredientSchema).optional(),
  /** custom only. */
  transcriptEnglish: z.string().optional(),
  /** custom only; present when the video's original language isn't English. */
  transcriptOtherLanguage: z.string().optional(),
  metadata: JobResultMetadataSchema,
});
export type JobSuccess = z.infer<typeof JobSuccessSchema>;

export const JobFailureSchema = z.object({
  success: z.literal(false),
  analysisId: z.string().min(1),
  reason: z.string().min(1),
  code: JobFailureCodeSchema.optional(),
});
export type JobFailure = z.infer<typeof JobFailureSchema>;

/** What the worker reports back; discriminated on `success`. */
export const JobResultSchema = z.discriminatedUnion("success", [
  JobSuccessSchema,
  JobFailureSchema,
]);
export type JobResult = z.infer<typeof JobResultSchema>;
