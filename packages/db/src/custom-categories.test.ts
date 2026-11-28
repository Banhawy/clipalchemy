import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import type { AnalysisViewRow } from "./analysis-queries";
import {
  createCustomCategory,
  createPromptTemplate,
  deleteCustomCategory,
  deletePromptTemplate,
  getCustomCategory,
  listCategoryAnalyses,
  listCustomCategories,
  listPromptTemplates,
  setCustomCategoryPublic,
  updateCustomCategory,
  updatePromptTemplate,
  type CustomCategoryDb,
} from "./custom-categories";

// Compile-time only: the real Prisma client must satisfy the injectable interface.
export function _prismaSatisfiesCustomCategoryDb(prisma: PrismaClient): CustomCategoryDb {
  return prisma;
}

interface CatRow {
  id: string;
  userId: string;
  name: string;
  description: string | null;
  isPublic: boolean;
  createdAt: Date;
  updatedAt: Date;
}
interface TplRow {
  id: string;
  customCategoryId: string;
  name: string;
  prompt: string;
  createdAt: Date;
  updatedAt: Date;
}
interface AnalysisRow extends AnalysisViewRow {
  userId: string;
  customCategoryId: string | null;
}

/** In-memory fake honouring the `where` shapes the data layer sends, incl. the relation filter. */
export function fakeDb(seed: { categories?: CatRow[]; templates?: TplRow[]; analyses?: AnalysisRow[] } = {}) {
  const categories = [...(seed.categories ?? [])];
  const templates = [...(seed.templates ?? [])];
  const analyses = [...(seed.analyses ?? [])];
  let seq = 0;
  const ownerOf = (customCategoryId: string) => categories.find((c) => c.id === customCategoryId)?.userId;
  const catOut = (c: CatRow) => ({
    id: c.id,
    name: c.name,
    description: c.description,
    isPublic: c.isPublic,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
    _count: { promptTemplates: templates.filter((t) => t.customCategoryId === c.id).length },
  });

  const db: CustomCategoryDb = {
    customCategory: {
      async findMany({ where }) {
        return categories
          .filter((c) => c.userId === where.userId)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .map(catOut);
      },
      async findFirst({ where }) {
        const c = categories.find((x) => x.id === where.id && x.userId === where.userId);
        return c ? catOut(c) : null;
      },
      async create({ data }) {
        const row: CatRow = {
          id: `cat${++seq}`,
          ...data,
          isPublic: false,
          createdAt: new Date(2026, 0, 1, 0, 0, seq),
          updatedAt: new Date(2026, 0, 1, 0, 0, seq),
        };
        categories.push(row);
        return catOut(row);
      },
      async updateMany({ where, data }) {
        const hits = categories.filter((c) => c.id === where.id && c.userId === where.userId);
        for (const c of hits) Object.assign(c, data);
        return { count: hits.length };
      },
      async deleteMany({ where }) {
        const hits = categories.filter((c) => c.id === where.id && c.userId === where.userId);
        for (const c of hits) {
          categories.splice(categories.indexOf(c), 1);
          // schema: PromptTemplate.onDelete Cascade; Analysis.onDelete SetNull
          for (let i = templates.length - 1; i >= 0; i--) {
            if (templates[i]!.customCategoryId === c.id) templates.splice(i, 1);
          }
          for (const a of analyses) if (a.customCategoryId === c.id) a.customCategoryId = null;
        }
        return { count: hits.length };
      },
    },
    promptTemplate: {
      async findMany({ where }) {
        return templates
          .filter((t) => t.customCategoryId === where.customCategoryId && ownerOf(t.customCategoryId) === where.customCategory.userId)
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      },
      async findFirst({ where }) {
        return templates.find((t) => t.id === where.id && ownerOf(t.customCategoryId) === where.customCategory.userId) ?? null;
      },
      async create({ data }) {
        const row: TplRow = {
          id: `tpl${++seq}`,
          ...data,
          createdAt: new Date(2026, 0, 1, 0, 0, seq),
          updatedAt: new Date(2026, 0, 1, 0, 0, seq),
        };
        templates.push(row);
        return row;
      },
      async updateMany({ where, data }) {
        const hits = templates.filter((t) => t.id === where.id && ownerOf(t.customCategoryId) === where.customCategory.userId);
        for (const t of hits) Object.assign(t, data);
        return { count: hits.length };
      },
      async deleteMany({ where }) {
        const hits = templates.filter((t) => t.id === where.id && ownerOf(t.customCategoryId) === where.customCategory.userId);
        for (const t of hits) templates.splice(templates.indexOf(t), 1);
        return { count: hits.length };
      },
    },
    analysis: {
      async findMany({ where, take }) {
        return analyses
          .filter((a) => a.userId === where.userId && a.customCategoryId === where.customCategoryId)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .slice(0, take);
      },
    },
  };
  return { db, categories, templates, analyses };
}

const cat = (over: Partial<CatRow> = {}): CatRow => ({
  id: "catA",
  userId: "userA",
  name: "Gym",
  description: null,
  isPublic: false,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
  ...over,
});
const tpl = (over: Partial<TplRow> = {}): TplRow => ({
  id: "tplA",
  customCategoryId: "catA",
  name: "Recap",
  prompt: "Summarise",
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
  ...over,
});
const analysis = (over: Partial<AnalysisRow> = {}): AnalysisRow => ({
  id: "an1",
  userId: "userA",
  customCategoryId: "catA",
  status: "complete",
  type: "custom",
  platform: "youtube",
  sourceUrl: "https://youtu.be/x",
  title: "T",
  output: "# T",
  thumbnailUrl: null,
  ingredients: null,
  transcriptEnglish: null,
  transcriptOtherLanguage: null,
  failureReason: null,
  createdAt: new Date("2026-01-02T00:00:00Z"),
  completedAt: new Date("2026-01-02T00:01:00Z"),
  ...over,
});

describe("Custom Category CRUD", () => {
  it("creates a category for the caller and lists only the caller's", async () => {
    const { db } = fakeDb({ categories: [cat({ id: "catB", userId: "userB", name: "Theirs" })] });
    const created = await createCustomCategory(db, "userA", { name: "Gym", description: "Workouts" });
    expect(created).toMatchObject({ name: "Gym", description: "Workouts", isPublic: false, templateCount: 0 });
    expect(created).not.toHaveProperty("userId");

    expect((await listCustomCategories(db, "userA")).map((c) => c.name)).toEqual(["Gym"]);
    expect((await listCustomCategories(db, "userB")).map((c) => c.name)).toEqual(["Theirs"]);
  });

  it("stores an absent description as null", async () => {
    const { db } = fakeDb();
    expect((await createCustomCategory(db, "userA", { name: "X" })).description).toBeNull();
  });

  it("gets, updates and deletes the owner's category", async () => {
    const { db } = fakeDb({ categories: [cat()], templates: [tpl()] });
    const got = await getCustomCategory(db, "userA", "catA");
    expect(got).toMatchObject({ ok: true, value: { id: "catA", templateCount: 1 } });

    const updated = await updateCustomCategory(db, "userA", "catA", { name: "Gym 2" });
    expect(updated).toMatchObject({ ok: true, value: { name: "Gym 2", description: null } });

    expect(await deleteCustomCategory(db, "userA", "catA")).toEqual({ ok: true, value: { id: "catA" } });
    expect(await getCustomCategory(db, "userA", "catA")).toEqual({ ok: false, error: "not_found" });
  });

  it("deleting a category deletes its templates and keeps (detaches) its analyses", async () => {
    const { db, templates, analyses } = fakeDb({
      categories: [cat()],
      templates: [tpl(), tpl({ id: "tplB" })],
      analyses: [analysis()],
    });
    await deleteCustomCategory(db, "userA", "catA");
    expect(templates).toHaveLength(0);
    expect(analyses).toHaveLength(1);
    expect(analyses[0]!.customCategoryId).toBeNull();
  });

  it("returns not_found for an unknown id", async () => {
    const { db } = fakeDb({ categories: [cat()] });
    expect(await getCustomCategory(db, "userA", "nope")).toEqual({ ok: false, error: "not_found" });
    expect(await updateCustomCategory(db, "userA", "nope", { name: "x" })).toEqual({ ok: false, error: "not_found" });
    expect(await deleteCustomCategory(db, "userA", "nope")).toEqual({ ok: false, error: "not_found" });
  });
});

describe("ownership isolation: user B cannot touch user A's category", () => {
  const seed = () => fakeDb({ categories: [cat()], templates: [tpl()], analyses: [analysis()] });

  it("cannot read it, directly or via list", async () => {
    const { db } = seed();
    expect(await getCustomCategory(db, "userB", "catA")).toEqual({ ok: false, error: "not_found" });
    expect(await listCustomCategories(db, "userB")).toEqual([]);
  });

  it("cannot edit it (and the row is unchanged)", async () => {
    const { db, categories } = seed();
    expect(await updateCustomCategory(db, "userB", "catA", { name: "Hacked" })).toEqual({ ok: false, error: "not_found" });
    expect(categories[0]!.name).toBe("Gym");
  });

  it("cannot delete it (and its templates survive)", async () => {
    const { db, categories, templates } = seed();
    expect(await deleteCustomCategory(db, "userB", "catA")).toEqual({ ok: false, error: "not_found" });
    expect(categories).toHaveLength(1);
    expect(templates).toHaveLength(1);
  });

  it("cannot toggle its visibility", async () => {
    const { db, categories } = seed();
    expect(await setCustomCategoryPublic(db, "userB", "catA", true)).toEqual({ ok: false, error: "not_found" });
    expect(categories[0]!.isPublic).toBe(false);
  });

  it("cannot list, create, edit or delete its templates", async () => {
    const { db, templates } = seed();
    expect(await listPromptTemplates(db, "userB", "catA")).toEqual({ ok: false, error: "not_found" });
    expect(await createPromptTemplate(db, "userB", "catA", { name: "x", prompt: "y" })).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(await updatePromptTemplate(db, "userB", "tplA", { name: "Hacked", prompt: "Hacked" })).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(await deletePromptTemplate(db, "userB", "tplA")).toEqual({ ok: false, error: "not_found" });
    expect(templates).toEqual([expect.objectContaining({ id: "tplA", name: "Recap", prompt: "Summarise" })]);
  });

  it("cannot see its analyses through the category", async () => {
    const { db } = seed();
    expect(await listCategoryAnalyses(db, "userB", "catA")).toEqual([]);
  });

  it("the owner still can (control)", async () => {
    const { db } = seed();
    expect((await listPromptTemplates(db, "userA", "catA")).ok).toBe(true);
    expect(await listCategoryAnalyses(db, "userA", "catA")).toHaveLength(1);
  });
});

describe("Prompt Template CRUD", () => {
  it("creates, lists (oldest first), updates and deletes templates in an owned category", async () => {
    const { db } = fakeDb({ categories: [cat()] });
    const a = await createPromptTemplate(db, "userA", "catA", { name: "A", prompt: "pa" });
    const b = await createPromptTemplate(db, "userA", "catA", { name: "B", prompt: "pb" });
    expect(a.ok && b.ok).toBe(true);

    const listed = await listPromptTemplates(db, "userA", "catA");
    expect(listed.ok && listed.value.map((t) => t.name)).toEqual(["A", "B"]);

    const id = a.ok ? a.value.id : "";
    const updated = await updatePromptTemplate(db, "userA", id, { name: "A2", prompt: "pa2" });
    expect(updated).toMatchObject({ ok: true, value: { name: "A2", prompt: "pa2" } });

    expect(await deletePromptTemplate(db, "userA", id)).toEqual({ ok: true, value: { id } });
    const after = await listPromptTemplates(db, "userA", "catA");
    expect(after.ok && after.value.map((t) => t.name)).toEqual(["B"]);
  });

  it("templates of two users' categories never mix", async () => {
    const { db } = fakeDb({
      categories: [cat(), cat({ id: "catB", userId: "userB" })],
      templates: [tpl(), tpl({ id: "tplB", customCategoryId: "catB" })],
    });
    const a = await listPromptTemplates(db, "userA", "catA");
    expect(a.ok && a.value.map((t) => t.id)).toEqual(["tplA"]);
    // user A asking for B's category by id gets not_found, not B's templates
    expect(await listPromptTemplates(db, "userA", "catB")).toEqual({ ok: false, error: "not_found" });
  });
});

describe("listCategoryAnalyses", () => {
  it("returns only that category's analyses for the owner, newest first, as views", async () => {
    const { db } = fakeDb({
      categories: [cat(), cat({ id: "catC" })],
      analyses: [
        analysis({ id: "old", createdAt: new Date("2026-01-01T00:00:00Z") }),
        analysis({ id: "new", createdAt: new Date("2026-01-03T00:00:00Z") }),
        analysis({ id: "other-cat", customCategoryId: "catC" }),
        analysis({ id: "other-user", userId: "userB" }),
      ],
    });
    const list = await listCategoryAnalyses(db, "userA", "catA");
    expect(list.map((a) => a.id)).toEqual(["new", "old"]);
    expect(list[0]).not.toHaveProperty("userId");
    expect(typeof list[0]!.createdAt).toBe("string");
  });
});

describe("setCustomCategoryPublic", () => {
  it("lets the owner toggle visibility both ways", async () => {
    const { db } = fakeDb({ categories: [cat()] });
    expect(await setCustomCategoryPublic(db, "userA", "catA", true)).toMatchObject({
      ok: true,
      value: { isPublic: true },
    });
    expect(await setCustomCategoryPublic(db, "userA", "catA", false)).toMatchObject({
      ok: true,
      value: { isPublic: false },
    });
  });

  it("returns not_found for an unknown id", async () => {
    const { db } = fakeDb({ categories: [cat()] });
    expect(await setCustomCategoryPublic(db, "userA", "nope", true)).toEqual({ ok: false, error: "not_found" });
  });
});
