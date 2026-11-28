import { z } from "zod";
import { AnalysisTypeSchema } from "./status";

/** Treat blank form fields ("") as absent. */
const optionalId = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().trim().min(1).max(100).optional(),
);

/**
 * What a user submits to start an Analysis (web form / server action input).
 * Lives in the contract so the shape has one definition; it is validated by
 * web before anything is created or enqueued.
 */
export const StartAnalysisInputSchema = z.object({
  url: z
    .string({ required_error: "Enter a video URL." })
    .trim()
    .min(1, "Enter a video URL.")
    .max(2048, "That URL is too long.")
    .url("Enter a valid video URL."),
  type: AnalysisTypeSchema,
  /** Only meaningful for `type: "custom"`. */
  customCategoryId: optionalId,
  promptTemplateId: optionalId,
});
export type StartAnalysisInput = z.infer<typeof StartAnalysisInputSchema>;
