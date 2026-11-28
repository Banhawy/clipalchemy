/**
 * Credit gating + charge-once timing (Slice 9, #37).
 *
 * - `evaluateCreditGate` / `planCreditCharge` are pure.
 * - `completeAnalysis` / `failAnalysis` / `markProcessing` are the DB layer. They take a
 *   minimal, injectable client (`AnalysisDb`) that the real Prisma client satisfies
 *   structurally (asserted at compile time in credits.test.ts).
 *
 * Charging rule: exactly ONE credit, only when a non-subscribed user's Analysis
 * genuinely completes — never on a cache hit (fixes the old app's free-analysis
 * bug the other way round: the old cache-hit path skipped the charge by accident;
 * here a cache hit is deliberately free, per PRD story 28), never on failure,
 * never twice (QStash retries), never below zero credits.
 */
import { transition, type AnalysisStatus } from "./status";
import { isSubscribed } from "./subscription";

// ---------------------------------------------------------------------------
// Pure: gate
// ---------------------------------------------------------------------------

export interface CreditGateUser {
  credits: number;
  subscriptionStatus: string | null;
}

export type CreditGateDecision =
  | { allowed: true }
  | { allowed: false; reason: "out_of_credits"; message: string };

export const OUT_OF_CREDITS_MESSAGE =
  "You're out of credits. Subscribe or buy more credits to analyze another video.";

/** Gate at dispatch time: subscribed users always pass; others need at least one credit. */
export function evaluateCreditGate(user: CreditGateUser): CreditGateDecision {
  if (isSubscribed(user)) return { allowed: true };
  if (user.credits > 0) return { allowed: true };
  return { allowed: false, reason: "out_of_credits", message: OUT_OF_CREDITS_MESSAGE };
}

// ---------------------------------------------------------------------------
// Pure: charge plan
// ---------------------------------------------------------------------------

export type CreditChargeSkipReason =
  | "failed"
  | "not_complete"
  | "already_charged"
  | "cache_hit"
  | "subscribed"
  | "no_credits";

export type CreditChargePlan =
  | { charge: true }
  | { charge: false; reason: CreditChargeSkipReason };

export interface PlanCreditChargeInput {
  user: CreditGateUser;
  /** `status` is the Analysis status being committed (i.e. after the succeed transition). */
  analysis: { status: AnalysisStatus; creditCharged: boolean };
  /** True when the Output was served from the analysis cache. */
  cached: boolean;
}

/**
 * Decide whether exactly one credit should be charged now.
 * Precedence of skip reasons is stable (and tested) but only the boolean matters to callers.
 */
export function planCreditCharge({ user, analysis, cached }: PlanCreditChargeInput): CreditChargePlan {
  if (analysis.status === "failed") return { charge: false, reason: "failed" };
  if (analysis.status !== "complete") return { charge: false, reason: "not_complete" };
  if (analysis.creditCharged) return { charge: false, reason: "already_charged" };
  if (cached) return { charge: false, reason: "cache_hit" };
  if (isSubscribed(user)) return { charge: false, reason: "subscribed" };
  // Credits must never go negative: a user who spent their last credit on a concurrent
  // Analysis gets this one free rather than a negative balance.
  if (user.credits <= 0) return { charge: false, reason: "no_credits" };
  return { charge: true };
}

// ---------------------------------------------------------------------------
// Injectable client
// ---------------------------------------------------------------------------

/** JSON input accepted for the Json columns (top-level `null` is intentionally excluded). */
export type JsonInput = string | number | boolean | JsonInput[] | { [key: string]: JsonInput | null };

export interface AnalysisRow {
  id: string;
  userId: string;
  status: AnalysisStatus;
  creditCharged: boolean;
}

export interface UserCreditRow {
  credits: number;
  subscriptionStatus: string | null;
}

/** Fields persisted on the Analysis when it completes (all Output fields). */
export interface AnalysisUpdateData {
  status?: AnalysisStatus;
  failureReason?: string | null;
  creditCharged?: boolean;
  completedAt?: Date | null;
  title?: string | null;
  output?: string | null;
  thumbnailUrl?: string | null;
  videoUrl?: string | null;
  mimeType?: string | null;
  hasThumbnail?: boolean;
  ingredients?: JsonInput;
  transcriptEnglish?: string | null;
  transcriptOtherLanguage?: string | null;
  metadata?: JsonInput;
}

export interface AnalysisTable {
  findUnique(args: {
    where: { id: string };
    select: { id: true; userId: true; status: true; creditCharged: true };
  }): Promise<AnalysisRow | null>;
  updateMany(args: {
    where: { id: string; status: AnalysisStatus };
    data: AnalysisUpdateData;
  }): Promise<{ count: number }>;
  update(args: { where: { id: string }; data: { creditCharged: boolean } }): Promise<unknown>;
}

export interface UserCreditTable {
  findUnique(args: {
    where: { id: string };
    select: { credits: true; subscriptionStatus: true };
  }): Promise<UserCreditRow | null>;
  updateMany(args: {
    where: { id: string; credits: { gt: number } };
    data: { credits: { decrement: number } };
  }): Promise<{ count: number }>;
}

/** The model delegates used inside a transaction. */
export interface AnalysisTx {
  analysis: AnalysisTable;
  user: UserCreditTable;
}

/** Minimal client: the real `PrismaClient` satisfies this (checked at compile time in tests). */
export interface AnalysisDb extends AnalysisTx {
  $transaction<T>(fn: (tx: AnalysisTx) => Promise<T>): Promise<T>;
}

const ROW_SELECT = { id: true, userId: true, status: true, creditCharged: true } as const;

// ---------------------------------------------------------------------------
// DB layer
// ---------------------------------------------------------------------------

export interface CompleteAnalysisInput {
  title: string;
  /** The markdown Output. */
  output: string;
  /** True when served from the analysis cache — such a completion is never charged. */
  cached: boolean;
  thumbnailUrl?: string | null;
  videoUrl?: string | null;
  mimeType?: string | null;
  hasThumbnail?: boolean;
  ingredients?: JsonInput;
  transcriptEnglish?: string | null;
  transcriptOtherLanguage?: string | null;
  metadata?: JsonInput;
  completedAt?: Date;
}

export type CompleteAnalysisResult =
  | { outcome: "completed"; charged: boolean; chargeDecision: CreditChargePlan }
  /** Already complete (retry / duplicate delivery): nothing written, nothing charged. */
  | { outcome: "already_complete"; charged: false }
  | { outcome: "not_found" };

/** Treat `metadata.cached === true` as a cache hit too, so a caller that forgets the flag can't charge. */
function isCachedResult(input: CompleteAnalysisInput): boolean {
  if (input.cached) return true;
  const meta = input.metadata;
  return typeof meta === "object" && meta !== null && !Array.isArray(meta) && meta.cached === true;
}

/**
 * Complete an Analysis and (if due) charge its single credit, atomically.
 *
 * Double-charge protection, in layers:
 * 1. one transaction — status flip, Output, creditCharged and the decrement commit together;
 * 2. the status flip is an `updateMany` guarded by the status we read (`processing`), so of
 *    two concurrent/retried deliveries only one gets `count === 1` and proceeds to charge;
 * 3. `planCreditCharge` refuses when `creditCharged` is already set;
 * 4. the decrement is `updateMany where credits > 0`, so the balance cannot go negative.
 *
 * Throws `IllegalTransitionError` if the Analysis is `pending` (never started) or `failed`.
 */
export async function completeAnalysis(
  db: AnalysisDb,
  analysisId: string,
  result: CompleteAnalysisInput,
): Promise<CompleteAnalysisResult> {
  const cached = isCachedResult(result);
  return db.$transaction(async (tx): Promise<CompleteAnalysisResult> => {
    const row = await tx.analysis.findUnique({ where: { id: analysisId }, select: ROW_SELECT });
    if (!row) return { outcome: "not_found" };
    if (row.status === "complete") return { outcome: "already_complete", charged: false };

    const next = transition(row.status, "succeed"); // throws IllegalTransitionError

    const user = await tx.user.findUnique({
      where: { id: row.userId },
      select: { credits: true, subscriptionStatus: true },
    });
    // A missing user is impossible (FK cascade); fail closed (no charge) if it ever happens.
    const plan: CreditChargePlan = user
      ? planCreditCharge({
          user,
          analysis: { status: next, creditCharged: row.creditCharged },
          cached,
        })
      : { charge: false, reason: "no_credits" };

    const flipped = await tx.analysis.updateMany({
      where: { id: analysisId, status: row.status },
      data: {
        status: next,
        failureReason: null,
        completedAt: result.completedAt ?? new Date(),
        title: result.title,
        output: result.output,
        thumbnailUrl: result.thumbnailUrl ?? null,
        videoUrl: result.videoUrl ?? null,
        mimeType: result.mimeType ?? null,
        hasThumbnail: result.hasThumbnail ?? Boolean(result.thumbnailUrl),
        ...(result.ingredients !== undefined && { ingredients: result.ingredients }),
        transcriptEnglish: result.transcriptEnglish ?? null,
        transcriptOtherLanguage: result.transcriptOtherLanguage ?? null,
        ...(result.metadata !== undefined && { metadata: result.metadata }),
      },
    });
    // Lost the race: a concurrent delivery already moved this Analysis out of `row.status`.
    if (flipped.count === 0) return { outcome: "already_complete", charged: false };

    if (!plan.charge) return { outcome: "completed", charged: false, chargeDecision: plan };

    const decremented = await tx.user.updateMany({
      where: { id: row.userId, credits: { gt: 0 } },
      data: { credits: { decrement: 1 } },
    });
    if (decremented.count === 0) {
      // Balance hit zero between read and write: complete for free rather than go negative.
      return { outcome: "completed", charged: false, chargeDecision: { charge: false, reason: "no_credits" } };
    }
    await tx.analysis.update({ where: { id: analysisId }, data: { creditCharged: true } });
    return { outcome: "completed", charged: true, chargeDecision: plan };
  });
}

export type FailAnalysisResult =
  | { outcome: "failed" }
  /** Already `failed` or `complete`: left untouched (a late failure never downgrades a success). */
  | { outcome: "already_terminal"; status: "complete" | "failed" }
  | { outcome: "not_found" };

/**
 * Mark an Analysis failed with a reason. Never charges. Idempotent for terminal Analyses.
 * `options.metadata` (e.g. the failure category) is stored on the Analysis' flexible metadata field.
 */
export async function failAnalysis(
  db: AnalysisDb,
  analysisId: string,
  reason: string,
  options: { metadata?: JsonInput } = {},
): Promise<FailAnalysisResult> {
  const row = await db.analysis.findUnique({ where: { id: analysisId }, select: ROW_SELECT });
  if (!row) return { outcome: "not_found" };
  if (row.status === "complete" || row.status === "failed") {
    return { outcome: "already_terminal", status: row.status };
  }
  const next = transition(row.status, "fail");
  const updated = await db.analysis.updateMany({
    where: { id: analysisId, status: row.status },
    data: {
      status: next,
      failureReason: reason,
      completedAt: new Date(),
      ...(options.metadata !== undefined && { metadata: options.metadata }),
    },
  });
  if (updated.count === 0) {
    // Raced with another writer; report whatever it settled on.
    const again = await db.analysis.findUnique({ where: { id: analysisId }, select: ROW_SELECT });
    if (again && (again.status === "complete" || again.status === "failed")) {
      return { outcome: "already_terminal", status: again.status };
    }
    return { outcome: "not_found" };
  }
  return { outcome: "failed" };
}

export type MarkProcessingResult =
  | { outcome: "started" }
  /** A retried delivery for an Analysis already being processed: proceed. */
  | { outcome: "already_processing" }
  /** Terminal: the worker should skip the job. */
  | { outcome: "already_terminal"; status: "complete" | "failed" }
  | { outcome: "not_found" };

/** `pending → processing`. Idempotent so a QStash retry of an in-flight job is not an error. */
export async function markProcessing(db: AnalysisDb, analysisId: string): Promise<MarkProcessingResult> {
  const row = await db.analysis.findUnique({ where: { id: analysisId }, select: ROW_SELECT });
  if (!row) return { outcome: "not_found" };
  if (row.status === "processing") return { outcome: "already_processing" };
  if (row.status === "complete" || row.status === "failed") {
    return { outcome: "already_terminal", status: row.status };
  }
  const next = transition(row.status, "start");
  const updated = await db.analysis.updateMany({
    where: { id: analysisId, status: row.status },
    data: { status: next },
  });
  if (updated.count === 0) {
    const again = await db.analysis.findUnique({ where: { id: analysisId }, select: ROW_SELECT });
    if (again?.status === "processing") return { outcome: "already_processing" };
    if (again && (again.status === "complete" || again.status === "failed")) {
      return { outcome: "already_terminal", status: again.status };
    }
    return { outcome: "not_found" };
  }
  return { outcome: "started" };
}
