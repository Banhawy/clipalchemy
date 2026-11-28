/**
 * Read-side queries for Analyses (Slice 2 #30 "list the user's Analyses", Slice 6 #34 polling).
 *
 * Takes a minimal, injectable client (like `credits.ts`) that the real `PrismaClient`
 * satisfies structurally (asserted at compile time in analysis-queries.test.ts).
 *
 * Ownership is enforced IN the query (`where: { userId }`), so a caller can never read
 * another user's Analysis by guessing an id. `toAnalysisView` is the only shape that
 * should leave the server: it omits internal flags (userId, creditCharged, videoUrl,
 * mimeType, hasThumbnail, metadata, updatedAt, ...).
 */
import type { AnalysisStatus } from "./status";

/** Columns fetched for every read. Anything not listed here never leaves the DB layer. */
export const ANALYSIS_VIEW_SELECT = {
  id: true,
  status: true,
  type: true,
  platform: true,
  sourceUrl: true,
  title: true,
  output: true,
  thumbnailUrl: true,
  ingredients: true,
  transcriptEnglish: true,
  transcriptOtherLanguage: true,
  failureReason: true,
  createdAt: true,
  completedAt: true,
} as const;

export interface AnalysisViewRow {
  id: string;
  status: AnalysisStatus;
  type: string;
  platform: string;
  sourceUrl: string;
  title: string | null;
  output: string | null;
  thumbnailUrl: string | null;
  /** Prisma `Json?` — validated/narrowed by `toAnalysisView`. */
  ingredients: unknown;
  transcriptEnglish: string | null;
  transcriptOtherLanguage: string | null;
  failureReason: string | null;
  createdAt: Date;
  completedAt: Date | null;
}

export interface AnalysisIngredientView {
  name: string;
  quantity: string;
  unit: string;
}

/** Public-safe, JSON-serialisable Analysis (what the API and pages expose). */
export interface AnalysisView {
  id: string;
  status: AnalysisStatus;
  type: string;
  platform: string;
  sourceUrl: string;
  title: string | null;
  output: string | null;
  thumbnailUrl: string | null;
  ingredients: AnalysisIngredientView[] | null;
  transcriptEnglish: string | null;
  transcriptOtherLanguage: string | null;
  failureReason: string | null;
  /** ISO-8601. */
  createdAt: string;
  /** ISO-8601, null until the Analysis reaches a terminal status. */
  completedAt: string | null;
}

function toIngredients(value: unknown): AnalysisIngredientView[] | null {
  if (!Array.isArray(value)) return null;
  const out: AnalysisIngredientView[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const rec = item as Record<string, unknown>;
    if (
      typeof rec.name === "string" &&
      typeof rec.quantity === "string" &&
      typeof rec.unit === "string"
    ) {
      out.push({ name: rec.name, quantity: rec.quantity, unit: rec.unit });
    }
  }
  return out;
}

/** Map a DB row to the public DTO, picking fields explicitly (never spreading the row). */
export function toAnalysisView(row: AnalysisViewRow): AnalysisView {
  return {
    id: row.id,
    status: row.status,
    type: row.type,
    platform: row.platform,
    sourceUrl: row.sourceUrl,
    title: row.title,
    output: row.output,
    thumbnailUrl: row.thumbnailUrl,
    ingredients: toIngredients(row.ingredients),
    transcriptEnglish: row.transcriptEnglish,
    transcriptOtherLanguage: row.transcriptOtherLanguage,
    failureReason: row.failureReason,
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
  };
}

// ---------------------------------------------------------------------------
// Injectable client
// ---------------------------------------------------------------------------

export interface AnalysisQueryTable {
  findMany(args: {
    where: { userId: string };
    orderBy: [{ createdAt: "desc" }, { id: "desc" }];
    take: number;
    cursor?: { id: string };
    select: typeof ANALYSIS_VIEW_SELECT;
  }): Promise<AnalysisViewRow[]>;
  findFirst(args: {
    where: { id: string; userId: string };
    select: typeof ANALYSIS_VIEW_SELECT;
  }): Promise<AnalysisViewRow | null>;
}

/** Minimal client: the real `PrismaClient` satisfies this (checked at compile time in tests). */
export interface AnalysisQueryDb {
  analysis: AnalysisQueryTable;
}

export const DEFAULT_ANALYSES_PAGE_SIZE = 20;
export const MAX_ANALYSES_PAGE_SIZE = 100;

export interface ListAnalysesOptions {
  /** Page size; clamped to [1, MAX_ANALYSES_PAGE_SIZE]. Defaults to DEFAULT_ANALYSES_PAGE_SIZE. */
  limit?: number;
  /** `nextCursor` from the previous page. */
  cursor?: string;
}

export interface AnalysisPage {
  items: AnalysisView[];
  /** Pass as `cursor` to fetch the next page; null on the last page. */
  nextCursor: string | null;
}

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_ANALYSES_PAGE_SIZE;
  return Math.min(Math.max(Math.trunc(limit), 1), MAX_ANALYSES_PAGE_SIZE);
}

/** The user's Analyses, newest first (ties broken by id so pages are stable). */
export async function listAnalysesForUser(
  db: AnalysisQueryDb,
  userId: string,
  options: ListAnalysesOptions = {},
): Promise<AnalysisPage> {
  const limit = clampLimit(options.limit);
  // Fetch one extra row to learn whether another page exists.
  const rows = await db.analysis.findMany({
    where: { userId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...(options.cursor ? { cursor: { id: options.cursor } } : {}),
    select: ANALYSIS_VIEW_SELECT,
  });
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  // The extra row is the first row of the next page; the cursor is inclusive.
  const next = hasMore ? rows[limit] : undefined;
  return {
    items: pageRows.map(toAnalysisView),
    nextCursor: next ? next.id : null,
  };
}

/** One Analysis, only if `userId` owns it; otherwise null (indistinguishable from "not found"). */
export async function getAnalysisForUser(
  db: AnalysisQueryDb,
  id: string,
  userId: string,
): Promise<AnalysisView | null> {
  const row = await db.analysis.findFirst({
    where: { id, userId },
    select: ANALYSIS_VIEW_SELECT,
  });
  return row ? toAnalysisView(row) : null;
}
