/**
 * Public Custom Category sharing (Slice 12, #40): read-side queries for the unauthenticated
 * `/c/[id]` pages, plus the public-safe DTOs.
 *
 * Visibility is enforced IN the query, not after it: a row is only returned when
 * `category.isPublic` (or, for the owner's preview, `category.userId === viewer`) holds in the
 * same `where` that selects it. A private / missing / someone-else's category all come back
 * `null` (the page 404s: existence is never revealed). The Analysis query additionally pins
 * `customCategoryId`, so an Analysis can only be read through the Category it belongs to, and
 * only once it is `complete`.
 *
 * What leaves this module is `toPublicAnalysisView` / `toPublicAnalysisCard` / the category
 * summary: explicit picks, never a spread of a row. No userId, creditCharged, failureReason,
 * metadata, or prompt/template. (`userId` is fetched only to decide `isOwnerPreview`.)
 */

/** Columns of the full public Analysis view. Anything not listed never leaves the DB layer. */
export const PUBLIC_ANALYSIS_SELECT = {
  id: true,
  title: true,
  output: true,
  thumbnailUrl: true,
  ingredients: true,
  transcriptEnglish: true,
  transcriptOtherLanguage: true,
  platform: true,
  sourceUrl: true,
  completedAt: true,
} as const;

/** Columns of a grid card (no Output, no transcripts). */
export const PUBLIC_ANALYSIS_CARD_SELECT = {
  id: true,
  title: true,
  thumbnailUrl: true,
  platform: true,
  completedAt: true,
} as const;

/** Newest Analyses shown on a public Category page. */
export const PUBLIC_CATEGORY_ANALYSES_LIMIT = 60;

export interface PublicAnalysisRow {
  id: string;
  title: string | null;
  output: string | null;
  thumbnailUrl: string | null;
  /** Prisma `Json?` — narrowed by `toPublicAnalysisView`. */
  ingredients: unknown;
  transcriptEnglish: string | null;
  transcriptOtherLanguage: string | null;
  platform: string;
  sourceUrl: string;
  completedAt: Date | null;
}

export interface PublicAnalysisCardRow {
  id: string;
  title: string | null;
  thumbnailUrl: string | null;
  platform: string;
  completedAt: Date | null;
}

export interface PublicIngredientView {
  name: string;
  quantity: string;
  unit: string;
}

/** The ONLY Analysis shape a public page may receive. */
export interface PublicAnalysisView {
  id: string;
  title: string | null;
  output: string | null;
  thumbnailUrl: string | null;
  ingredients: PublicIngredientView[] | null;
  transcriptEnglish: string | null;
  transcriptOtherLanguage: string | null;
  platform: string;
  sourceUrl: string;
  /** ISO-8601. */
  completedAt: string | null;
}

export interface PublicAnalysisCard {
  id: string;
  title: string | null;
  thumbnailUrl: string | null;
  platform: string;
  /** ISO-8601. */
  completedAt: string | null;
}

export interface PublicCategorySummary {
  id: string;
  name: string;
  description: string | null;
}

// Same narrowing as `toAnalysisView` (kept local: this module is the public whitelist).
function toIngredients(value: unknown): PublicIngredientView[] | null {
  if (!Array.isArray(value)) return null;
  const out: PublicIngredientView[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.name === "string" && typeof rec.quantity === "string" && typeof rec.unit === "string") {
      out.push({ name: rec.name, quantity: rec.quantity, unit: rec.unit });
    }
  }
  return out;
}

export function toPublicAnalysisView(row: PublicAnalysisRow): PublicAnalysisView {
  return {
    id: row.id,
    title: row.title,
    output: row.output,
    thumbnailUrl: row.thumbnailUrl,
    ingredients: toIngredients(row.ingredients),
    transcriptEnglish: row.transcriptEnglish,
    transcriptOtherLanguage: row.transcriptOtherLanguage,
    platform: row.platform,
    sourceUrl: row.sourceUrl,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
  };
}

export function toPublicAnalysisCard(row: PublicAnalysisCardRow): PublicAnalysisCard {
  return {
    id: row.id,
    title: row.title,
    thumbnailUrl: row.thumbnailUrl,
    platform: row.platform,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
  };
}

// ---------------------------------------------------------------------------
// Injectable client
// ---------------------------------------------------------------------------

/** Anyone sees public categories; the signed-in owner additionally sees their own. */
export type CategoryVisibilityWhere = { isPublic: true } | { OR: [{ isPublic: true }, { userId: string }] };

export function visibleCategoryWhere(viewerUserId: string | null | undefined): CategoryVisibilityWhere {
  return viewerUserId ? { OR: [{ isPublic: true }, { userId: viewerUserId }] } : { isPublic: true };
}

// Not `as const`: Prisma's `orderBy` wants a mutable array.
const PUBLIC_CATEGORY_ANALYSES_SELECT = {
  where: { status: "complete" as const },
  orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }],
  take: PUBLIC_CATEGORY_ANALYSES_LIMIT,
  select: PUBLIC_ANALYSIS_CARD_SELECT,
};

const PUBLIC_CATEGORY_SELECT = {
  id: true,
  name: true,
  description: true,
  isPublic: true,
  userId: true,
  analyses: PUBLIC_CATEGORY_ANALYSES_SELECT,
} as const;

const PUBLIC_ANALYSIS_QUERY_SELECT = {
  ...PUBLIC_ANALYSIS_SELECT,
  customCategory: { select: { id: true, name: true, isPublic: true, userId: true } },
} as const;

export interface PublicCategoryRow {
  id: string;
  name: string;
  description: string | null;
  isPublic: boolean;
  userId: string;
  analyses: PublicAnalysisCardRow[];
}

export interface PublicAnalysisQueryRow extends PublicAnalysisRow {
  customCategory: { id: string; name: string; isPublic: boolean; userId: string } | null;
}

export interface PublicQueryDb {
  customCategory: {
    findFirst(args: {
      where: { id: string } & CategoryVisibilityWhere;
      select: typeof PUBLIC_CATEGORY_SELECT;
    }): Promise<PublicCategoryRow | null>;
  };
  analysis: {
    findFirst(args: {
      where: {
        id: string;
        status: "complete";
        customCategoryId: string;
        customCategory: CategoryVisibilityWhere;
      };
      select: typeof PUBLIC_ANALYSIS_QUERY_SELECT;
    }): Promise<PublicAnalysisQueryRow | null>;
  };
}

export interface PublicCategoryPage {
  category: PublicCategorySummary;
  /** `complete` Analyses only, newest first. */
  analyses: PublicAnalysisCard[];
  /** True when the category is private and the viewer is its owner (show a "Private" banner). */
  isOwnerPreview: boolean;
}

export interface PublicAnalysisPage {
  category: { id: string; name: string };
  analysis: PublicAnalysisView;
  isOwnerPreview: boolean;
}

/**
 * A public Category + its complete Analyses, in ONE scoped query. `null` unless the category
 * is public, or private and owned by `viewerUserId` (owner preview). Never reveals which.
 */
export async function getPublicCategory(
  db: PublicQueryDb,
  categoryId: string,
  viewerUserId: string | null = null,
): Promise<PublicCategoryPage | null> {
  const row = await db.customCategory.findFirst({
    where: { id: categoryId, ...visibleCategoryWhere(viewerUserId) },
    select: PUBLIC_CATEGORY_SELECT,
  });
  if (!row) return null;
  return {
    category: { id: row.id, name: row.name, description: row.description },
    analyses: row.analyses.map(toPublicAnalysisCard),
    isOwnerPreview: !row.isPublic && viewerUserId !== null && row.userId === viewerUserId,
  };
}

/**
 * One `complete` Analysis, readable only through the Category it belongs to, and only when
 * that Category is visible to the viewer — all in ONE scoped query. `null` otherwise.
 */
export async function getPublicAnalysis(
  db: PublicQueryDb,
  categoryId: string,
  analysisId: string,
  viewerUserId: string | null = null,
): Promise<PublicAnalysisPage | null> {
  const row = await db.analysis.findFirst({
    where: {
      id: analysisId,
      status: "complete",
      customCategoryId: categoryId,
      customCategory: visibleCategoryWhere(viewerUserId),
    },
    select: PUBLIC_ANALYSIS_QUERY_SELECT,
  });
  if (!row || !row.customCategory) return null;
  const { customCategory } = row;
  return {
    category: { id: customCategory.id, name: customCategory.name },
    analysis: toPublicAnalysisView(row),
    isOwnerPreview: !customCategory.isPublic && viewerUserId !== null && customCategory.userId === viewerUserId,
  };
}
