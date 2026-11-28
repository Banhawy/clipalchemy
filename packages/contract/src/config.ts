import { AnalysisTypeSchema, type AnalysisType } from "./status";
import type { PromptTemplateInput } from "./job";

/**
 * A plain JSON-Schema-style object usable directly as a Gemini structured-output
 * `responseSchema` (with `responseMimeType: "application/json"`). Deliberately
 * NOT a Zod instance — it must serialize as-is into the API request.
 */
export interface ResponseSchema {
  type: "object" | "array" | "string" | "number" | "integer" | "boolean";
  description?: string;
  properties?: Record<string, ResponseSchema>;
  items?: ResponseSchema;
  required?: string[];
}

export interface SupportedAnalysisConfig {
  supported: true;
  prompt: string;
  systemInstruction: string;
  responseSchema: ResponseSchema;
}

export interface UnsupportedAnalysisConfig {
  supported: false;
  reason: string;
}

export type AnalysisConfig = SupportedAnalysisConfig | UnsupportedAnalysisConfig;

export const DEFAULT_CUSTOM_PROMPT = "Describe this video";

// Ported from `archive/wasp:app/src/categories/operations.ts` (prompts) and the
// Firebase Video Processor `functions/src/index.ts` (system instructions + schemas).
const COOKING_PROMPT =
  "In markdown, Write a detailed recipe and cooking instructions in this video";
// Old text had the typo "measurments"; corrected here.
const FACE_MASKS_PROMPT =
  "In neat markdown, write the ingredients and its measurements plus benefits and instructions on how to apply from the mask made in this video.";

const COOKING_SYSTEM_INSTRUCTION =
  "You are an expert cooking video analyzer. Analyze the provided cooking video and respond with a detailed recipe and cooking instructions. Output should be in markdown.";
const FACE_MASKS_SYSTEM_INSTRUCTION =
  "You are an expert face mask video analyzer. Analyze the provided face mask video and respond with a detailed recipe and application instructions. Output should be in markdown.";
const CUSTOM_SYSTEM_INSTRUCTION =
  "You are an expert video analyzer. Analyze the provided video content and respond with a detailed analysis based on the user's prompt. Output should be in markdown.";

const DIY_UNSUPPORTED_REASON =
  'Analysis type "diy" is not supported yet (Coming Soon).';

// Builders return fresh objects so callers can't mutate shared module state.
const ingredientsSchema = (): ResponseSchema => ({
  type: "array",
  items: {
    type: "object",
    properties: {
      name: { type: "string" },
      quantity: { type: "string" },
      unit: { type: "string" },
    },
    required: ["name", "quantity", "unit"],
  },
});

const cookingResponseSchema = (): ResponseSchema => ({
  type: "object",
  description:
    "Schema for video analysis output. Output is the analysis text, title is the video title, and ingredients is an array of objects with name, quantity, and unit.",
  properties: {
    output: {
      type: "string",
      description:
        "Detailed recipe and cooking instructions extracted from the video in markdown",
    },
    title: { type: "string" },
    ingredients: ingredientsSchema(),
  },
  required: ["output", "title", "ingredients"],
});

const faceMasksResponseSchema = (): ResponseSchema => ({
  type: "object",
  description:
    "Schema for video analysis output. Output is the analysis text, title is the video title, and ingredients is an array of objects with name, quantity, and unit.",
  properties: {
    output: {
      type: "string",
      description:
        "Detailed recipe and application instructions extracted from the video in markdown",
    },
    title: { type: "string" },
    ingredients: ingredientsSchema(),
  },
  required: ["output", "title", "ingredients"],
});

const customResponseSchema = (): ResponseSchema => ({
  type: "object",
  description:
    "Schema for custom video analysis output. Output is the analysis text and title is the video title.",
  properties: {
    output: {
      type: "string",
      description: "Detailed analysis of the video content in markdown",
    },
    title: { type: "string" },
    transcriptEnglish: {
      type: "string",
      description: "Transcript of the video content",
    },
    transcriptOtherLanguage: {
      type: "string",
      description:
        "Transcript of the video content in the original language, if applicable",
    },
  },
  required: ["output", "title", "transcriptEnglish"],
});

/**
 * Maps an Analysis Type to the prompt, system instruction and structured
 * response schema the Video Processor sends to the model. Pure.
 *
 * - `custom` uses the Prompt Template's prompt (default "Describe this video").
 * - `diy` returns `{ supported: false }` instead of throwing (Coming Soon).
 * - An unknown `type` throws a `ZodError` (never silently falls through).
 */
export function resolveAnalysisConfig(
  type: AnalysisType,
  promptTemplate?: Pick<PromptTemplateInput, "prompt"> | null,
): AnalysisConfig {
  // Validate at runtime too: callers may hold an untyped value.
  const parsedType = AnalysisTypeSchema.parse(type);

  switch (parsedType) {
    case "cooking":
      return {
        supported: true,
        prompt: COOKING_PROMPT,
        systemInstruction: COOKING_SYSTEM_INSTRUCTION,
        responseSchema: cookingResponseSchema(),
      };
    case "face-masks":
      return {
        supported: true,
        prompt: FACE_MASKS_PROMPT,
        systemInstruction: FACE_MASKS_SYSTEM_INSTRUCTION,
        responseSchema: faceMasksResponseSchema(),
      };
    case "custom": {
      const templatePrompt = promptTemplate?.prompt?.trim();
      return {
        supported: true,
        prompt: templatePrompt ? templatePrompt : DEFAULT_CUSTOM_PROMPT,
        systemInstruction: CUSTOM_SYSTEM_INSTRUCTION,
        responseSchema: customResponseSchema(),
      };
    }
    case "diy":
      return { supported: false, reason: DIY_UNSUPPORTED_REASON };
  }
}
