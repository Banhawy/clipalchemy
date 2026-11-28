import { readFile } from "node:fs/promises";
import { ApiError, GoogleGenAI, type GenerateContentParameters, type Part } from "@google/genai";
import type { Ingredient, SupportedAnalysisConfig } from "@clipalchemy/contract";
import { GEMINI_INLINE_LIMIT_BYTES } from "../lib";
import { PipelineError } from "./errors";
import { toGeminiSchema } from "./schema";

export const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash-lite";
const DEFAULT_TIMEOUT_MS = 180_000;

const MODEL_ERROR_MESSAGE = "The AI model couldn't analyze this video. Please try again in a moment.";
const TIMEOUT_MESSAGE = "The AI model took too long to analyze this video. Please try again.";
const INVALID_RESPONSE_MESSAGE =
  "The AI model returned an unexpected response. Please try again.";

/** The slice of the SDK client we use. `GoogleGenAI` satisfies it structurally. */
export interface GeminiClient {
  models: {
    generateContent(params: GenerateContentParameters): Promise<{ text?: string | undefined }>;
  };
}

export interface GeminiDeps {
  /** Builds the SDK client. Defaults to `new GoogleGenAI({ apiKey })`. Tests inject a fake. */
  createClient?: (apiKey: string) => GeminiClient;
  readFile?: (path: string) => Promise<Buffer>;
  /** Hard ceiling for the whole model call. Default 3 minutes. */
  timeoutMs?: number;
}

export interface AnalyzeVideoInput {
  filePath: string;
  mimeType: string;
  config: SupportedAnalysisConfig;
  apiKey?: string;
  model?: string;
}

/** The fields of a `JobSuccess` that come from the model. */
export interface AnalysisOutput {
  title: string;
  /** Markdown. */
  output: string;
  ingredients?: Ingredient[];
  transcriptEnglish?: string;
  transcriptOtherLanguage?: string;
  /** Model that produced it. */
  model: string;
}

const defaultCreateClient = (apiKey: string): GeminiClient => new GoogleGenAI({ apiKey });

/**
 * Send the (<= 20MB) video inline to Gemini with the resolved prompt, system
 * instruction and structured response schema, then parse + validate the JSON.
 * Throws `PipelineError` (`model_error` | `timeout` | `invalid_model_response`).
 */
export async function analyzeVideo(
  input: AnalyzeVideoInput,
  deps: GeminiDeps = {},
): Promise<AnalysisOutput> {
  let data: Buffer;
  try {
    data = await (deps.readFile ?? readFile)(input.filePath);
  } catch (cause) {
    throw new PipelineError("model_error", MODEL_ERROR_MESSAGE, { cause });
  }
  if (data.length > GEMINI_INLINE_LIMIT_BYTES) {
    // The media layer guarantees this; guard so a bug there can't become a confusing API 400.
    throw new PipelineError("video_too_large", "This video is too large to analyze.");
  }
  return generate(
    { inlineData: { mimeType: input.mimeType, data: data.toString("base64") } },
    input,
    deps,
  );
}

export interface AnalyzeYoutubeUrlInput {
  /** Canonical public YouTube watch URL (see `planYoutubeDirect`). */
  url: string;
  config: SupportedAnalysisConfig;
  apiKey?: string;
  model?: string;
}

/**
 * Same call as `analyzeVideo`, but Gemini fetches the (public) YouTube video itself, so
 * nothing is downloaded or compressed here. Same prompt, system instruction, response
 * schema and error mapping; a rejected URL surfaces as `PipelineError("model_error")`.
 */
export async function analyzeYoutubeUrl(
  input: AnalyzeYoutubeUrlInput,
  deps: GeminiDeps = {},
): Promise<AnalysisOutput> {
  return generate({ fileData: { fileUri: input.url } }, input, deps);
}

/** The model call shared by the inline-bytes and YouTube-URL inputs. */
async function generate(
  videoPart: Part,
  input: { config: SupportedAnalysisConfig; apiKey?: string; model?: string },
  deps: GeminiDeps,
): Promise<AnalysisOutput> {
  const model = input.model ?? DEFAULT_GEMINI_MODEL;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  if (!input.apiKey && !deps.createClient) {
    throw new PipelineError("model_error", MODEL_ERROR_MESSAGE, {
      cause: new Error("Gemini API key is not configured"),
    });
  }

  const client = (deps.createClient ?? defaultCreateClient)(input.apiKey ?? "");
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new PipelineError("timeout", TIMEOUT_MESSAGE));
    }, timeoutMs);
  });

  let text: string | undefined;
  try {
    const call = client.models.generateContent({
      model,
      contents: [
        {
          role: "user",
          parts: [videoPart, { text: input.config.prompt }],
        },
      ],
      config: {
        systemInstruction: input.config.systemInstruction,
        responseMimeType: "application/json",
        responseSchema: toGeminiSchema(input.config.responseSchema),
        abortSignal: controller.signal,
      },
    });
    // Race so a client that ignores the abort signal still can't hang the job.
    // `call` may reject after losing the race; swallow that to avoid an unhandled rejection.
    call.catch(() => {});
    const response = await Promise.race([call, timedOut]);
    text = response.text;
  } catch (err) {
    if (err instanceof PipelineError) throw err;
    throw mapSdkError(err);
  } finally {
    clearTimeout(timer);
  }

  return parseModelOutput(text, input.config, model);
}

function mapSdkError(err: unknown): PipelineError {
  const name = err instanceof Error ? err.name : "";
  const status = err instanceof ApiError ? err.status : undefined;
  if (name === "AbortError" || name === "TimeoutError" || status === 408 || status === 504) {
    return new PipelineError("timeout", TIMEOUT_MESSAGE, { cause: err });
  }
  return new PipelineError("model_error", MODEL_ERROR_MESSAGE, { cause: err });
}

function invalid(detail: string, cause?: unknown): PipelineError {
  return new PipelineError("invalid_model_response", INVALID_RESPONSE_MESSAGE, {
    cause: cause ?? new Error(detail),
  });
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Models occasionally wrap JSON in a ```json fence despite responseMimeType. */
function stripFence(text: string): string {
  const m = /^\s*```(?:json)?\s*([\s\S]*?)\s*```\s*$/.exec(text);
  return m ? m[1]! : text;
}

/** Pure: raw model text → validated `AnalysisOutput`. Exported for tests. */
export function parseModelOutput(
  text: string | undefined,
  config: Pick<SupportedAnalysisConfig, "responseSchema">,
  model: string,
): AnalysisOutput {
  if (!text || !text.trim()) throw invalid("model returned no text");

  let json: unknown;
  try {
    json = JSON.parse(stripFence(text));
  } catch (cause) {
    throw invalid("model returned non-JSON text", cause);
  }
  if (!isRecord(json)) throw invalid("model JSON is not an object");

  // The contract's response schema is the authority on which fields must exist.
  for (const key of config.responseSchema.required ?? []) {
    if (json[key] === undefined || json[key] === null) throw invalid(`missing required field "${key}"`);
  }

  const title = json.title;
  const output = json.output;
  if (typeof title !== "string" || !title.trim()) throw invalid("title missing or empty");
  if (typeof output !== "string" || !output.trim()) throw invalid("output missing or empty");

  const result: AnalysisOutput = { title: title.trim(), output, model };

  if (json.ingredients !== undefined && json.ingredients !== null) {
    if (!Array.isArray(json.ingredients)) throw invalid("ingredients is not an array");
    result.ingredients = json.ingredients.map(parseIngredient);
  }
  for (const key of ["transcriptEnglish", "transcriptOtherLanguage"] as const) {
    const value = json[key];
    if (value === undefined || value === null) continue;
    if (typeof value !== "string") throw invalid(`${key} is not a string`);
    // Empty / whitespace-only transcripts carry no information; omit them.
    if (value.trim()) result[key] = value;
  }
  return result;
}

function parseIngredient(raw: unknown): Ingredient {
  if (!isRecord(raw) || typeof raw.name !== "string" || !raw.name.trim()) {
    throw invalid("ingredient is malformed");
  }
  // Models sometimes emit numeric quantities despite the string schema.
  const asText = (v: unknown): string => {
    if (typeof v === "string") return v;
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
    if (v === undefined || v === null) return "";
    throw invalid("ingredient quantity/unit is malformed");
  };
  return { name: raw.name.trim(), quantity: asText(raw.quantity), unit: asText(raw.unit) };
}
