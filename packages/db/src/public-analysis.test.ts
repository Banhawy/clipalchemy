import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import {
  PUBLIC_CATEGORY_ANALYSES_LIMIT,
  getPublicAnalysis,
  getPublicCategory,
  toPublicAnalysisCard,
  toPublicAnalysisView,
  visibleCategoryWhere,
  type CategoryVisibilityWhere,
  type PublicQueryDb,
} from "./public-analysis";

// Compile-time only: the real Prisma client must satisfy the injectable interface.
export function _prismaSatisfiesPublicQueryDb(prisma: PrismaClient): PublicQueryDb {
  return prisma;
}

interface Cat {
  id: string;
  userId: string;
  name: string;
  description: string | null;
  isPublic: boolean;
}
interface An {
  id: string;
  customCategoryId: string | null;
  status: "pending" | "processing" | "complete" | "failed";
  createdAt: Date;
  completedAt: Date | null;
  title: string | null;
  output: string | null;
  thumbnailUrl: string | null;
  ingredients: unknown;
  transcriptEnglish: string | null;
  transcriptOtherLanguage: string | null;
  platform: string;
  sourceUrl: string;
  // Private fields that must never reach a public DTO:
  userId: string;
  creditCharged: boolean;
  failureReason: string | null;
  metadata: unknown;
  promptTemplateId: string | null;
}

function matchesVisibility(c: Cat, where: CategoryVisibilityWhere): boolean {
  if ("OR" in where) return where.OR.some((clause) => ("isPublic" in clause ? c.isPublic : c.userId === clause.userId));
  return c.isPublic === where.isPublic;
}

/** In-memory fake that honours the exact `where` shapes the queries send. */
function fakeDb(categories: Cat[], analyses: An[]) {
  const calls: unknown[] = [];
  const db: PublicQueryDb = {
    customCategory: {
      async findFirst(args) {
        calls.push(args);
        const { id, ...visibility } = args.where;
        const c = categories.find((x) => x.id === id && matchesVisibility(x, visibility as CategoryVisibilityWhere));
        if (!c) return null;
        const cards = analyses
          .filter((a) => a.customCategoryId === c.id && a.status === args.select.analyses.where.status)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .slice(0, args.select.analyses.take)
          // simulate Prisma `select`: only the selected columns come back
          .map((a) => ({ id: a.id, title: a.title, thumbnailUrl: a.thumbnailUrl, platform: a.platform, completedAt: a.completedAt }));
        return { id: c.id, name: c.name, description: c.description, isPublic: c.isPublic, userId: c.userId, analyses: cards };
      },
    },
    analysis: {
      async findFirst(args) {
        calls.push(args);
        const a = analyses.find((x) => x.id === args.where.id);
        if (!a || a.status !== args.where.status || a.customCategoryId !== args.where.customCategoryId) return null;
        const c = categories.find((x) => x.id === a.customCategoryId);
        if (!c || !matchesVisibility(c, args.where.customCategory)) return null;
        return {
          id: a.id,
          title: a.title,
          output: a.output,
          thumbnailUrl: a.thumbnailUrl,
          ingredients: a.ingredients,
          transcriptEnglish: a.transcriptEnglish,
          transcriptOtherLanguage: a.transcriptOtherLanguage,
          platform: a.platform,
          sourceUrl: a.sourceUrl,
          completedAt: a.completedAt,
          customCategory: { id: c.id, name: c.name, isPublic: c.isPublic, userId: c.userId },
        };
      },
    },
  };
  return { db, calls };
}

const cat = (over: Partial<Cat> = {}): Cat => ({
  id: "pub",
  userId: "owner",
  name: "Gym",
  description: "Workouts",
  isPublic: true,
  ...over,
});
const an = (over: Partial<An> = {}): An => ({
  id: "a1",
  customCategoryId: "pub",
  status: "complete",
  createdAt: new Date("2026-01-02T00:00:00Z"),
  completedAt: new Date("2026-01-02T00:01:00Z"),
  title: "Leg day",
  output: "# Leg day",
  thumbnailUrl: "https://example.com/t.jpg",
  ingredients: null,
  transcriptEnglish: "hello",
  transcriptOtherLanguage: null,
  platform: "youtube",
  sourceUrl: "https://youtu.be/x",
  userId: "owner",
  creditCharged: true,
  failureReason: null,
  metadata: { model: "secret" },
  promptTemplateId: "tpl-secret",
  ...over,
});

const seed = () =>
  fakeDb(
    [
      cat(),
      cat({ id: "priv", name: "Private one", isPublic: false }),
      cat({ id: "otherPub", userId: "someone", isPublic: true }),
    ],
    [
      an({ id: "ok" }),
      an({ id: "ok2", createdAt: new Date("2026-01-03T00:00:00Z") }),
      an({ id: "pending", status: "pending", completedAt: null }),
      an({ id: "processing", status: "processing", completedAt: null }),
      an({ id: "failed", status: "failed", completedAt: null, failureReason: "boom" }),
      an({ id: "inPriv", customCategoryId: "priv" }),
      an({ id: "inOther", customCategoryId: "otherPub", userId: "someone" }),
      an({ id: "detached", customCategoryId: null }),
    ],
  );

describe("visibleCategoryWhere", () => {
  it("anonymous: public only", () => {
    expect(visibleCategoryWhere(null)).toEqual({ isPublic: true });
    expect(visibleCategoryWhere(undefined)).toEqual({ isPublic: true });
  });
  it("signed in: public OR own", () => {
    expect(visibleCategoryWhere("u1")).toEqual({ OR: [{ isPublic: true }, { userId: "u1" }] });
  });
});

describe("getPublicCategory visibility matrix", () => {
  it("anonymous sees a public category with its complete analyses only, newest first", async () => {
    const { db } = seed();
    const page = await getPublicCategory(db, "pub", null);
    expect(page).not.toBeNull();
    expect(page!.category).toEqual({ id: "pub", name: "Gym", description: "Workouts" });
    expect(page!.analyses.map((a) => a.id)).toEqual(["ok2", "ok"]);
    expect(page!.isOwnerPreview).toBe(false);
  });

  it("hides pending / processing / failed analyses and other categories' analyses", async () => {
    const { db } = seed();
    const ids = (await getPublicCategory(db, "pub", null))!.analyses.map((a) => a.id);
    for (const hidden of ["pending", "processing", "failed", "inPriv", "inOther", "detached"]) {
      expect(ids).not.toContain(hidden);
    }
  });

  it("anonymous gets null for a private category (same as a missing one)", async () => {
    const { db } = seed();
    expect(await getPublicCategory(db, "priv", null)).toBeNull();
    expect(await getPublicCategory(db, "does-not-exist", null)).toBeNull();
  });

  it("another signed-in user gets null for a private category", async () => {
    const { db } = seed();
    expect(await getPublicCategory(db, "priv", "intruder")).toBeNull();
  });

  it("the owner previews their own private category, flagged as a preview", async () => {
    const { db } = seed();
    const page = await getPublicCategory(db, "priv", "owner");
    expect(page).not.toBeNull();
    expect(page!.isOwnerPreview).toBe(true);
    expect(page!.analyses.map((a) => a.id)).toEqual(["inPriv"]);
  });

  it("the owner viewing their PUBLIC category is not flagged as a preview", async () => {
    const { db } = seed();
    expect((await getPublicCategory(db, "pub", "owner"))!.isOwnerPreview).toBe(false);
  });

  it("a signed-in non-owner can view another user's public category", async () => {
    const { db } = seed();
    expect(await getPublicCategory(db, "otherPub", "owner")).not.toBeNull();
  });

  it("scopes visibility and the status filter inside ONE query", async () => {
    const { db, calls } = seed();
    await getPublicCategory(db, "pub", "owner");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      where: { id: "pub", OR: [{ isPublic: true }, { userId: "owner" }] },
      select: { analyses: { where: { status: "complete" }, take: PUBLIC_CATEGORY_ANALYSES_LIMIT } },
    });
  });

  it("cards carry only whitelisted keys", async () => {
    const { db } = seed();
    const card = (await getPublicCategory(db, "pub", null))!.analyses[0]!;
    expect(Object.keys(card).sort()).toEqual(["completedAt", "id", "platform", "thumbnailUrl", "title"]);
  });
});

describe("getPublicAnalysis visibility matrix", () => {
  it("anonymous reads a complete analysis of a public category", async () => {
    const { db } = seed();
    const page = await getPublicAnalysis(db, "pub", "ok", null);
    expect(page).not.toBeNull();
    expect(page!.analysis.title).toBe("Leg day");
    expect(page!.category).toEqual({ id: "pub", name: "Gym" });
    expect(page!.isOwnerPreview).toBe(false);
  });

  it("hides a non-complete analysis", async () => {
    const { db } = seed();
    for (const id of ["pending", "processing", "failed"]) {
      expect(await getPublicAnalysis(db, "pub", id, null)).toBeNull();
      expect(await getPublicAnalysis(db, "pub", id, "owner")).toBeNull();
    }
  });

  it("hides an analysis requested through a DIFFERENT category than it belongs to", async () => {
    const { db } = seed();
    // `ok` belongs to `pub`; asking for it under another public category must fail
    expect(await getPublicAnalysis(db, "otherPub", "ok", null)).toBeNull();
    // and `inOther` (another owner's public category) is not reachable via `pub`
    expect(await getPublicAnalysis(db, "pub", "inOther", null)).toBeNull();
    // a detached analysis (category deleted) is never public
    expect(await getPublicAnalysis(db, "pub", "detached", null)).toBeNull();
  });

  it("hides analyses of a private category from anonymous and other users", async () => {
    const { db } = seed();
    expect(await getPublicAnalysis(db, "priv", "inPriv", null)).toBeNull();
    expect(await getPublicAnalysis(db, "priv", "inPriv", "intruder")).toBeNull();
  });

  it("lets the owner preview an analysis of their private category", async () => {
    const { db } = seed();
    const page = await getPublicAnalysis(db, "priv", "inPriv", "owner");
    expect(page).not.toBeNull();
    expect(page!.isOwnerPreview).toBe(true);
  });

  it("returns null for unknown ids", async () => {
    const { db } = seed();
    expect(await getPublicAnalysis(db, "pub", "nope", null)).toBeNull();
    expect(await getPublicAnalysis(db, "nope", "ok", null)).toBeNull();
  });

  it("checks status, category membership and visibility in ONE query", async () => {
    const { db, calls } = seed();
    await getPublicAnalysis(db, "pub", "ok", null);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      where: { id: "ok", status: "complete", customCategoryId: "pub", customCategory: { isPublic: true } },
    });
  });

  it("never exposes private fields on the returned page", async () => {
    const { db } = seed();
    const page = await getPublicAnalysis(db, "pub", "ok", "owner");
    const json = JSON.stringify(page);
    for (const secret of ["tpl-secret", "secret", "creditCharged", "failureReason", "userId", "owner"]) {
      expect(json).not.toContain(secret);
    }
  });
});

describe("toPublicAnalysisView (field whitelist)", () => {
  const row = {
    id: "a1",
    title: "T",
    output: "# T",
    thumbnailUrl: null,
    ingredients: [{ name: "Egg", quantity: "2", unit: "" }, { nope: true }, "x"],
    transcriptEnglish: "hi",
    transcriptOtherLanguage: "hola",
    platform: "tiktok",
    sourceUrl: "https://tiktok.com/x",
    completedAt: new Date("2026-02-01T00:00:00.000Z"),
  };

  it("has EXACTLY the public keys", () => {
    expect(Object.keys(toPublicAnalysisView(row)).sort()).toEqual(
      [
        "completedAt",
        "id",
        "ingredients",
        "output",
        "platform",
        "sourceUrl",
        "thumbnailUrl",
        "title",
        "transcriptEnglish",
        "transcriptOtherLanguage",
      ].sort(),
    );
  });

  it("does not copy extra columns even if the row carries them", () => {
    const dirty = {
      ...row,
      userId: "u",
      creditCharged: true,
      failureReason: "x",
      metadata: { a: 1 },
      promptTemplateId: "t",
      prompt: "secret prompt",
    };
    const view = toPublicAnalysisView(dirty);
    for (const key of ["userId", "creditCharged", "failureReason", "metadata", "promptTemplateId", "prompt"]) {
      expect(view).not.toHaveProperty(key);
    }
  });

  it("narrows ingredients, serialises dates, keeps nulls", () => {
    const view = toPublicAnalysisView(row);
    expect(view.ingredients).toEqual([{ name: "Egg", quantity: "2", unit: "" }]);
    expect(view.completedAt).toBe("2026-02-01T00:00:00.000Z");
    expect(toPublicAnalysisView({ ...row, ingredients: null, completedAt: null })).toMatchObject({
      ingredients: null,
      completedAt: null,
    });
  });

  it("card mapper has exactly the card keys", () => {
    expect(Object.keys(toPublicAnalysisCard({ ...row })).sort()).toEqual([
      "completedAt",
      "id",
      "platform",
      "thumbnailUrl",
      "title",
    ]);
  });
});
