/**
 * Dispatch core (Slice 6, #34): validate → gate → create `pending` Analysis → enqueue.
 *
 * Pure-ish: every side effect goes through injected `deps` (`db`, `queue`, `getUser`), so
 * the whole matrix is unit-tested with fakes (no network, no DB). Expected failures are
 * returned as `{ ok: false, error }`, never thrown.
 *
 * The web tier only creates the `pending` row and enqueues. The worker owns
 * `processing` / `complete` / `failed` (+ the credit charge) from there. The one status
 * write web makes is `failAnalysis` when the enqueue itself fails, so the user never
 * watches an Analysis that no worker will ever pick up.
 */
import {
  JobRequestSchema,
  PromptTemplateInputSchema,
  StartAnalysisInputSchema,
  detectPlatform,
  type JobRequest,
  type Platform,
} from "@clipalchemy/contract";
import {
  evaluateCreditGate,
  failAnalysis,
  type AnalysisDb,
  type AnalysisTable,
  type CreditGateUser,
} from "@clipalchemy/db";

export type StartAnalysisErrorCode =
  | "invalid_input"
  | "diy_unavailable"
  | "unsupported_platform"
  | "user_not_found"
  | "out_of_credits"
  | "invalid_prompt_template"
  | "enqueue_failed";

export interface StartAnalysisError {
  code: StartAnalysisErrorCode;
  message: string;
}

export type StartAnalysisResult =
  | { ok: true; analysisId: string }
  | { ok: false; error: StartAnalysisError };

/** The queue seam. Production: QStash (`lib/qstash-queue.ts`). Tests: a fake. */
export interface JobQueue {
  enqueue(job: JobRequest): Promise<void>;
}

export interface PromptTemplateRow {
  id: string;
  name: string;
  prompt: string;
  customCategoryId: string;
  customCategory: { userId: string };
}

export interface CreateAnalysisData {
  userId: string;
  sourceUrl: string;
  platform: Platform;
  type: string;
  customCategoryId?: string;
  promptTemplateId?: string;
}

/** `AnalysisDb` (for `failAnalysis`) plus the two extra delegates dispatch needs. */
export interface StartAnalysisDb extends AnalysisDb {
  analysis: AnalysisTable & {
    create(args: { data: CreateAnalysisData; select: { id: true } }): Promise<{ id: string }>;
  };
  promptTemplate: {
    findUnique(args: {
      where: { id: string };
      select: {
        id: true;
        name: true;
        prompt: true;
        customCategoryId: true;
        customCategory: { select: { userId: true } };
      };
    }): Promise<PromptTemplateRow | null>;
  };
}

export interface StartAnalysisDeps {
  db: StartAnalysisDb;
  queue: JobQueue;
  /** Credit-relevant fields of the calling user; null when the user row no longer exists. */
  getUser: (userId: string) => Promise<CreditGateUser | null>;
  /** Defaults to `console.error`. */
  logError?: (message: string, cause: unknown) => void;
}

export const DIY_COMING_SOON_MESSAGE = "DIY Projects are Coming Soon. Pick another category for now.";
export const UNSUPPORTED_PLATFORM_MESSAGE =
  "That link isn't supported. Paste a public Instagram, TikTok, YouTube or Facebook video URL.";
export const ENQUEUE_FAILED_MESSAGE = "We couldn't start your analysis. Please try again.";
export const QUEUE_FAILURE_REASON = "Could not queue the job";
const INVALID_TEMPLATE_MESSAGE = "Choose one of your own Prompt Templates for a custom analysis.";

const fail = (code: StartAnalysisErrorCode, message: string): StartAnalysisResult => ({
  ok: false,
  error: { code, message },
});

export async function startAnalysis(
  args: { userId: string; input: unknown },
  deps: StartAnalysisDeps,
): Promise<StartAnalysisResult> {
  const { userId } = args;
  const logError = deps.logError ?? ((m, c) => console.error(m, c));

  const parsed = StartAnalysisInputSchema.safeParse(args.input);
  if (!parsed.success) {
    return fail("invalid_input", parsed.error.issues[0]?.message ?? "Invalid input.");
  }
  const input = parsed.data;

  if (input.type === "diy") return fail("diy_unavailable", DIY_COMING_SOON_MESSAGE);

  const platform = detectPlatform(input.url);
  if (!platform) return fail("unsupported_platform", UNSUPPORTED_PLATFORM_MESSAGE);

  const user = await deps.getUser(userId);
  if (!user) return fail("user_not_found", "Your account could not be found. Please sign in again.");
  const gate = evaluateCreditGate(user);
  if (!gate.allowed) return fail("out_of_credits", gate.message);

  // Custom: the Prompt Template must exist AND belong to the caller (via its Custom Category).
  // "Missing" and "someone else's" are deliberately indistinguishable.
  let promptTemplate: JobRequest["promptTemplate"];
  let customCategoryId: string | undefined;
  let promptTemplateId: string | undefined;
  if (input.type === "custom") {
    if (!input.promptTemplateId) return fail("invalid_prompt_template", INVALID_TEMPLATE_MESSAGE);
    const row = await deps.db.promptTemplate.findUnique({
      where: { id: input.promptTemplateId },
      select: {
        id: true,
        name: true,
        prompt: true,
        customCategoryId: true,
        customCategory: { select: { userId: true } },
      },
    });
    const owned = row !== null && row.customCategory.userId === userId;
    const categoryMatches = !input.customCategoryId || input.customCategoryId === row?.customCategoryId;
    if (!row || !owned || !categoryMatches) return fail("invalid_prompt_template", INVALID_TEMPLATE_MESSAGE);

    const template = PromptTemplateInputSchema.safeParse({ name: row.name, prompt: row.prompt });
    if (!template.success) {
      return fail("invalid_prompt_template", "That Prompt Template has an empty prompt.");
    }
    promptTemplate = template.data;
    customCategoryId = row.customCategoryId; // authoritative: from the template, not the client
    promptTemplateId = row.id;
  }
  // Built-in types ignore any submitted category / template ids.

  const created = await deps.db.analysis.create({
    data: {
      userId,
      sourceUrl: input.url,
      platform,
      type: input.type,
      ...(customCategoryId && { customCategoryId }),
      ...(promptTemplateId && { promptTemplateId }),
    },
    select: { id: true },
  });

  const job = JobRequestSchema.safeParse({
    analysisId: created.id,
    videoUrl: input.url,
    platform,
    type: input.type,
    ...(promptTemplate && { promptTemplate }),
  });
  if (!job.success) {
    // Defensive: the inputs above were already validated, so this should be unreachable.
    logError("startAnalysis: built an invalid JobRequest", job.error);
    await markFailedBestEffort(deps, created.id, logError);
    return fail("enqueue_failed", ENQUEUE_FAILED_MESSAGE);
  }

  try {
    await deps.queue.enqueue(job.data);
  } catch (cause) {
    logError("startAnalysis: enqueue failed", cause);
    await markFailedBestEffort(deps, created.id, logError);
    return fail("enqueue_failed", ENQUEUE_FAILED_MESSAGE);
  }

  return { ok: true, analysisId: created.id };
}

async function markFailedBestEffort(
  deps: StartAnalysisDeps,
  analysisId: string,
  logError: (message: string, cause: unknown) => void,
): Promise<void> {
  try {
    await failAnalysis(deps.db, analysisId, QUEUE_FAILURE_REASON);
  } catch (cause) {
    logError("startAnalysis: could not mark Analysis failed", cause);
  }
}
