import { z } from "zod";
import { PromptTemplateInputSchema } from "./job";

export const CUSTOM_CATEGORY_NAME_MAX = 80;
export const CUSTOM_CATEGORY_DESCRIPTION_MAX = 500;
export const PROMPT_TEMPLATE_NAME_MAX = 80;
export const PROMPT_TEMPLATE_PROMPT_MAX = 4000;

/** Treat a blank form field ("" / whitespace) as absent. */
const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

/**
 * What a user submits to create or edit a Custom Category. Validated by web before anything
 * is written; the same schema serves create and update.
 */
export const CustomCategoryInputSchema = z.object({
  name: z
    .string({ required_error: "Enter a name." })
    .trim()
    .min(1, "Enter a name.")
    .max(CUSTOM_CATEGORY_NAME_MAX, `Keep the name to ${CUSTOM_CATEGORY_NAME_MAX} characters or fewer.`),
  description: z.preprocess(
    blankToUndefined,
    z
      .string()
      .trim()
      .max(
        CUSTOM_CATEGORY_DESCRIPTION_MAX,
        `Keep the description to ${CUSTOM_CATEGORY_DESCRIPTION_MAX} characters or fewer.`,
      )
      .optional(),
  ),
});
export type CustomCategoryInput = z.infer<typeof CustomCategoryInputSchema>;

/**
 * What a user submits to create or edit a Prompt Template. Extends the job-side
 * `PromptTemplateInputSchema` (name optional, prompt non-empty) with the storage limits:
 * a name is required for a saved template, and the prompt is capped.
 */
export const PromptTemplateWriteSchema = PromptTemplateInputSchema.extend({
  name: z
    .string({ required_error: "Enter a name." })
    .trim()
    .min(1, "Enter a name.")
    .max(PROMPT_TEMPLATE_NAME_MAX, `Keep the name to ${PROMPT_TEMPLATE_NAME_MAX} characters or fewer.`),
  prompt: z
    .string({ required_error: "Enter a prompt." })
    .trim()
    .min(1, "Enter a prompt.")
    .max(
      PROMPT_TEMPLATE_PROMPT_MAX,
      `Keep the prompt to ${PROMPT_TEMPLATE_PROMPT_MAX} characters or fewer.`,
    ),
});
export type PromptTemplateWrite = z.infer<typeof PromptTemplateWriteSchema>;
