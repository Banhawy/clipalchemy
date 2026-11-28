/**
 * Pure helpers for the Custom Category UI + server actions (Slice 11/12). No React, no Next,
 * no DB: form parsing → contract schema, error mapping, routes. Unit-tested in
 * `custom-categories.test.ts`.
 *
 * CONTEXT.md: every Custom Category collapses to the `custom` Analysis Type; the Prompt
 * Template only swaps the prompt.
 */
import {
  CustomCategoryInputSchema,
  PromptTemplateWriteSchema,
  type CustomCategoryInput,
  type PromptTemplateWrite,
} from "@clipalchemy/contract";

// --- routes ----------------------------------------------------------------

export const NEW_CUSTOM_CATEGORY_HREF = "/categories/custom/new";
export const customCategoryHref = (id: string) => `/categories/custom/${id}`;
/** Public share path (`/c/[id]`). */
export const publicCategoryHref = (id: string) => `/c/${id}`;
export const publicAnalysisHref = (categoryId: string, analysisId: string) => `/c/${categoryId}/${analysisId}`;

/**
 * Ids are Prisma `cuid()`s. Anything else cannot exist, so routes 404 without a DB round-trip.
 * (Also keeps junk like `../` or 5 kB strings out of queries.)
 */
const CUID_RE = /^c[a-z0-9]{20,30}$/;
export function isPlausibleId(value: unknown): value is string {
  return typeof value === "string" && CUID_RE.test(value);
}

// --- form state ------------------------------------------------------------

export interface FieldErrors {
  name?: string;
  description?: string;
  prompt?: string;
}

export interface FormValues {
  name?: string;
  description?: string;
  prompt?: string;
}

/** What every Custom Category / Prompt Template action returns to `useActionState`. */
export interface CustomFormState {
  /** Form-level error (not tied to one field), e.g. "That category no longer exists." */
  error: string | null;
  fieldErrors: FieldErrors;
  /** Submitted values, echoed back so a failed submit doesn't wipe the form. */
  values?: FormValues;
  /** True after a successful save that stays on the page. */
  saved?: boolean;
}

export const INITIAL_FORM_STATE: CustomFormState = { error: null, fieldErrors: {} };

export const NOT_FOUND_MESSAGE = "That category no longer exists.";
export const TEMPLATE_NOT_FOUND_MESSAGE = "That Prompt Template no longer exists.";
export const GENERIC_SAVE_ERROR = "We couldn't save that. Please try again.";

// --- parsing ---------------------------------------------------------------

function str(formData: FormData, key: string): string | undefined {
  const value = formData.get(key);
  return typeof value === "string" ? value : undefined;
}

/** First message per field (`name` / `description` / `prompt`); unknown paths are ignored. */
export function issuesToFieldErrors(issues: readonly { path: readonly (string | number)[]; message: string }[]): FieldErrors {
  const out: FieldErrors = {};
  for (const issue of issues) {
    const key = issue.path[0];
    if ((key === "name" || key === "description" || key === "prompt") && !out[key]) out[key] = issue.message;
  }
  return out;
}

export type ParseResult<T> =
  | { ok: true; data: T }
  | { ok: false; fieldErrors: FieldErrors; values: FormValues };

export function parseCategoryForm(formData: FormData): ParseResult<CustomCategoryInput> {
  const values: FormValues = { name: str(formData, "name") ?? "", description: str(formData, "description") ?? "" };
  const parsed = CustomCategoryInputSchema.safeParse({ name: values.name, description: values.description });
  if (parsed.success) return { ok: true, data: parsed.data };
  return { ok: false, fieldErrors: issuesToFieldErrors(parsed.error.issues), values };
}

export function parseTemplateForm(formData: FormData): ParseResult<PromptTemplateWrite> {
  const values: FormValues = { name: str(formData, "name") ?? "", prompt: str(formData, "prompt") ?? "" };
  const parsed = PromptTemplateWriteSchema.safeParse({ name: values.name, prompt: values.prompt });
  if (parsed.success) return { ok: true, data: parsed.data };
  return { ok: false, fieldErrors: issuesToFieldErrors(parsed.error.issues), values };
}

/** An id field from a hidden input: trimmed string, or null when absent / implausible. */
export function idFromForm(formData: FormData, key: string): string | null {
  const value = str(formData, key)?.trim();
  return isPlausibleId(value) ? value : null;
}

/** `isPublic` hidden field: only the literal strings "true" / "false" are accepted. */
export function visibilityFromForm(formData: FormData): boolean | null {
  const value = str(formData, "isPublic");
  if (value === "true") return true;
  if (value === "false") return false;
  return null;
}

// --- failure → state -------------------------------------------------------

export function validationFailure(result: { fieldErrors: FieldErrors; values: FormValues }): CustomFormState {
  return { error: null, fieldErrors: result.fieldErrors, values: result.values };
}

export function failure(error: string, values?: FormValues): CustomFormState {
  return { error, fieldErrors: {}, ...(values && { values }) };
}

// --- run form ---------------------------------------------------------------

export interface TemplateOption {
  id: string;
  name: string;
}

/** The run form needs at least one Prompt Template; says why it can't submit otherwise. */
export function runFormAvailability(templates: readonly TemplateOption[]): { canRun: boolean; reason: string | null } {
  if (templates.length === 0) {
    return { canRun: false, reason: "Add a Prompt Template below before you run an analysis." };
  }
  return { canRun: true, reason: null };
}

/** Hidden fields the run form sends through the EXISTING start-analysis action. */
export function runFormFields(categoryId: string): Record<string, string> {
  return { type: "custom", customCategoryId: categoryId };
}

// --- transcripts ------------------------------------------------------------

export interface TranscriptSection {
  key: "english" | "original";
  label: string;
  text: string;
}

/**
 * Transcript blocks to render under an Output: English first, then the original language,
 * each only when it has text. `[]` when the Analysis has neither (cooking / face-masks, or a
 * custom analysis without speech).
 */
export function transcriptSections(a: {
  transcriptEnglish?: string | null;
  transcriptOtherLanguage?: string | null;
}): TranscriptSection[] {
  const sections: TranscriptSection[] = [];
  const english = a.transcriptEnglish?.trim();
  const original = a.transcriptOtherLanguage?.trim();
  if (english) sections.push({ key: "english", label: "Transcript (English)", text: english });
  if (original) sections.push({ key: "original", label: "Transcript (original language)", text: original });
  return sections;
}

// --- misc --------------------------------------------------------------------

export function templateCountLabel(count: number): string {
  return count === 1 ? "1 Prompt Template" : `${count} Prompt Templates`;
}
