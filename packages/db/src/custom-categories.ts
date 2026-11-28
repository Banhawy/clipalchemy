/**
 * Custom Categories + Prompt Templates (Slice 11, #39).
 *
 * Every function takes the CALLING user's id and bakes it into the query's `where`, so another
 * user's rows can never be read, changed or deleted — there is no "fetch then compare" window,
 * and "missing" and "someone else's" are the same `not_found`. A Prompt Template is only
 * reachable through a Custom Category the caller owns (`customCategory: { userId }`).
 *
 * Takes a minimal injectable client (like `analysis-queries.ts`) that the real `PrismaClient`
 * satisfies structurally (asserted at compile time in custom-categories.test.ts). Expected
 * failures come back as result objects, never thrown.
 *
 * Deleting a category deletes its templates (schema `onDelete: Cascade`) and keeps its
 * Analyses (`customCategoryId` is set to null: `onDelete: SetNull`).
 */
import { ANALYSIS_VIEW_SELECT, toAnalysisView, type AnalysisView, type AnalysisViewRow } from "./analysis-queries";

export const CUSTOM_CATEGORY_SELECT = {
  id: true,
  name: true,
  description: true,
  isPublic: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { promptTemplates: true } },
} as const;

export const PROMPT_TEMPLATE_SELECT = {
  id: true,
  customCategoryId: true,
  name: true,
  prompt: true,
  createdAt: true,
  updatedAt: true,
} as const;

export interface CustomCategoryRow {
  id: string;
  name: string;
  description: string | null;
  isPublic: boolean;
  createdAt: Date;
  updatedAt: Date;
  _count: { promptTemplates: number };
}

export interface PromptTemplateRow {
  id: string;
  customCategoryId: string;
  name: string;
  prompt: string;
  createdAt: Date;
  updatedAt: Date;
}

/** JSON-serialisable Custom Category (never carries `userId`). */
export interface CustomCategoryView {
  id: string;
  name: string;
  description: string | null;
  isPublic: boolean;
  templateCount: number;
  /** ISO-8601. */
  createdAt: string;
  updatedAt: string;
}

export interface PromptTemplateView {
  id: string;
  customCategoryId: string;
  name: string;
  prompt: string;
  createdAt: string;
  updatedAt: string;
}

export function toCustomCategoryView(row: CustomCategoryRow): CustomCategoryView {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    isPublic: row.isPublic,
    templateCount: row._count.promptTemplates,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toPromptTemplateView(row: PromptTemplateRow): PromptTemplateView {
  return {
    id: row.id,
    customCategoryId: row.customCategoryId,
    name: row.name,
    prompt: row.prompt,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Injectable client
// ---------------------------------------------------------------------------

export interface CustomCategoryTable {
  findMany(args: {
    where: { userId: string };
    orderBy: { createdAt: "desc" };
    select: typeof CUSTOM_CATEGORY_SELECT;
  }): Promise<CustomCategoryRow[]>;
  findFirst(args: {
    where: { id: string; userId: string };
    select: typeof CUSTOM_CATEGORY_SELECT;
  }): Promise<CustomCategoryRow | null>;
  create(args: {
    data: { userId: string; name: string; description: string | null };
    select: typeof CUSTOM_CATEGORY_SELECT;
  }): Promise<CustomCategoryRow>;
  updateMany(args: {
    where: { id: string; userId: string };
    data: { name?: string; description?: string | null; isPublic?: boolean };
  }): Promise<{ count: number }>;
  deleteMany(args: { where: { id: string; userId: string } }): Promise<{ count: number }>;
}

export interface PromptTemplateTable {
  findMany(args: {
    where: { customCategoryId: string; customCategory: { userId: string } };
    orderBy: { createdAt: "asc" };
    select: typeof PROMPT_TEMPLATE_SELECT;
  }): Promise<PromptTemplateRow[]>;
  findFirst(args: {
    where: { id: string; customCategory: { userId: string } };
    select: typeof PROMPT_TEMPLATE_SELECT;
  }): Promise<PromptTemplateRow | null>;
  create(args: {
    data: { customCategoryId: string; name: string; prompt: string };
    select: typeof PROMPT_TEMPLATE_SELECT;
  }): Promise<PromptTemplateRow>;
  updateMany(args: {
    where: { id: string; customCategory: { userId: string } };
    data: { name?: string; prompt?: string };
  }): Promise<{ count: number }>;
  deleteMany(args: { where: { id: string; customCategory: { userId: string } } }): Promise<{ count: number }>;
}

export interface CategoryAnalysisTable {
  findMany(args: {
    where: { userId: string; customCategoryId: string };
    orderBy: [{ createdAt: "desc" }, { id: "desc" }];
    take: number;
    select: typeof ANALYSIS_VIEW_SELECT;
  }): Promise<AnalysisViewRow[]>;
}

/** Minimal client: the real `PrismaClient` satisfies this (checked at compile time in tests). */
export interface CustomCategoryDb {
  customCategory: CustomCategoryTable;
  promptTemplate: PromptTemplateTable;
  analysis: CategoryAnalysisTable;
}

export type NotFound = { ok: false; error: "not_found" };
export type Found<T> = { ok: true; value: T };
export type OwnedResult<T> = Found<T> | NotFound;

const NOT_FOUND: NotFound = { ok: false, error: "not_found" };
const found = <T>(value: T): Found<T> => ({ ok: true, value });

// ---------------------------------------------------------------------------
// Custom Categories
// ---------------------------------------------------------------------------

export interface CustomCategoryWrite {
  name: string;
  description?: string | undefined;
}

/** The user's Custom Categories, newest first. */
export async function listCustomCategories(db: CustomCategoryDb, userId: string): Promise<CustomCategoryView[]> {
  const rows = await db.customCategory.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    select: CUSTOM_CATEGORY_SELECT,
  });
  return rows.map(toCustomCategoryView);
}

/** One Custom Category, only if `userId` owns it. */
export async function getCustomCategory(
  db: CustomCategoryDb,
  userId: string,
  id: string,
): Promise<OwnedResult<CustomCategoryView>> {
  const row = await db.customCategory.findFirst({ where: { id, userId }, select: CUSTOM_CATEGORY_SELECT });
  return row ? found(toCustomCategoryView(row)) : NOT_FOUND;
}

export async function createCustomCategory(
  db: CustomCategoryDb,
  userId: string,
  input: CustomCategoryWrite,
): Promise<CustomCategoryView> {
  const row = await db.customCategory.create({
    data: { userId, name: input.name, description: input.description ?? null },
    select: CUSTOM_CATEGORY_SELECT,
  });
  return toCustomCategoryView(row);
}

export async function updateCustomCategory(
  db: CustomCategoryDb,
  userId: string,
  id: string,
  input: CustomCategoryWrite,
): Promise<OwnedResult<CustomCategoryView>> {
  const { count } = await db.customCategory.updateMany({
    where: { id, userId },
    data: { name: input.name, description: input.description ?? null },
  });
  if (count === 0) return NOT_FOUND;
  return getCustomCategory(db, userId, id);
}

/** Deletes the category and (by cascade) its templates; its Analyses are kept, detached. */
export async function deleteCustomCategory(
  db: CustomCategoryDb,
  userId: string,
  id: string,
): Promise<OwnedResult<{ id: string }>> {
  const { count } = await db.customCategory.deleteMany({ where: { id, userId } });
  return count === 0 ? NOT_FOUND : found({ id });
}

/** The category's most recent Analyses (any status), newest first. Owner-scoped. */
export async function listCategoryAnalyses(
  db: CustomCategoryDb,
  userId: string,
  customCategoryId: string,
  limit = 10,
): Promise<AnalysisView[]> {
  const take = Math.min(Math.max(Math.trunc(limit) || 1, 1), 100);
  const rows = await db.analysis.findMany({
    where: { userId, customCategoryId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take,
    select: ANALYSIS_VIEW_SELECT,
  });
  return rows.map(toAnalysisView);
}

// ---------------------------------------------------------------------------
// Prompt Templates (reachable only through a category the caller owns)
// ---------------------------------------------------------------------------

export interface PromptTemplateWriteInput {
  name: string;
  prompt: string;
}

/** `not_found` when the category is missing or not the caller's. */
export async function listPromptTemplates(
  db: CustomCategoryDb,
  userId: string,
  customCategoryId: string,
): Promise<OwnedResult<PromptTemplateView[]>> {
  const owner = await db.customCategory.findFirst({
    where: { id: customCategoryId, userId },
    select: CUSTOM_CATEGORY_SELECT,
  });
  if (!owner) return NOT_FOUND;
  const rows = await db.promptTemplate.findMany({
    where: { customCategoryId, customCategory: { userId } },
    orderBy: { createdAt: "asc" },
    select: PROMPT_TEMPLATE_SELECT,
  });
  return found(rows.map(toPromptTemplateView));
}

export async function createPromptTemplate(
  db: CustomCategoryDb,
  userId: string,
  customCategoryId: string,
  input: PromptTemplateWriteInput,
): Promise<OwnedResult<PromptTemplateView>> {
  // Ownership of the parent is checked first; a category's owner never changes, so there is
  // no window in which this create can land under someone else's category.
  const owner = await db.customCategory.findFirst({
    where: { id: customCategoryId, userId },
    select: CUSTOM_CATEGORY_SELECT,
  });
  if (!owner) return NOT_FOUND;
  const row = await db.promptTemplate.create({
    data: { customCategoryId, name: input.name, prompt: input.prompt },
    select: PROMPT_TEMPLATE_SELECT,
  });
  return found(toPromptTemplateView(row));
}

export async function updatePromptTemplate(
  db: CustomCategoryDb,
  userId: string,
  templateId: string,
  input: PromptTemplateWriteInput,
): Promise<OwnedResult<PromptTemplateView>> {
  const { count } = await db.promptTemplate.updateMany({
    where: { id: templateId, customCategory: { userId } },
    data: { name: input.name, prompt: input.prompt },
  });
  if (count === 0) return NOT_FOUND;
  const row = await db.promptTemplate.findFirst({
    where: { id: templateId, customCategory: { userId } },
    select: PROMPT_TEMPLATE_SELECT,
  });
  return row ? found(toPromptTemplateView(row)) : NOT_FOUND;
}

export async function deletePromptTemplate(
  db: CustomCategoryDb,
  userId: string,
  templateId: string,
): Promise<OwnedResult<{ id: string }>> {
  const { count } = await db.promptTemplate.deleteMany({
    where: { id: templateId, customCategory: { userId } },
  });
  return count === 0 ? NOT_FOUND : found({ id: templateId });
}

// ---------------------------------------------------------------------------
// Visibility (Slice 12, #40)
// ---------------------------------------------------------------------------

/** Owner-only: mark a Custom Category public or private. */
export async function setCustomCategoryPublic(
  db: CustomCategoryDb,
  userId: string,
  id: string,
  isPublic: boolean,
): Promise<OwnedResult<CustomCategoryView>> {
  const { count } = await db.customCategory.updateMany({ where: { id, userId }, data: { isPublic } });
  if (count === 0) return NOT_FOUND;
  return getCustomCategory(db, userId, id);
}
