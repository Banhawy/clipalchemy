import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import {
  ANALYSIS_VIEW_SELECT,
  getAnalysisForUser,
  listAnalysesForUser,
  toAnalysisView,
  type AnalysisQueryDb,
  type AnalysisViewRow,
} from "./analysis-queries";

// Compile-time only: the real Prisma client must satisfy the injectable interface.
export function _prismaSatisfiesAnalysisQueryDb(prisma: PrismaClient): AnalysisQueryDb {
  return prisma;
}

function row(overrides: Partial<AnalysisViewRow> = {}): AnalysisViewRow {
  return {
    id: "a1",
    status: "complete",
    type: "cooking",
    platform: "youtube",
    sourceUrl: "https://youtu.be/x",
    title: "Pasta",
    output: "# Pasta",
    thumbnailUrl: "https://example.com/t.jpg",
    ingredients: [{ name: "Pasta", quantity: "200", unit: "g" }],
    transcriptEnglish: null,
    transcriptOtherLanguage: null,
    failureReason: null,
    createdAt: new Date("2026-01-02T00:00:00.000Z"),
    completedAt: new Date("2026-01-02T00:01:00.000Z"),
    ...overrides,
  };
}

type StoredRow = AnalysisViewRow & { userId: string; creditCharged: boolean; metadata: unknown };

/** In-memory fake honouring where.userId, newest-first ordering, take and inclusive cursor. */
function fakeDb(rows: StoredRow[]) {
  const calls: unknown[] = [];
  const db: AnalysisQueryDb = {
    analysis: {
      async findMany(args) {
        calls.push(args);
        const sorted = rows
          .filter((r) => r.userId === args.where.userId)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1));
        const start = args.cursor ? sorted.findIndex((r) => r.id === args.cursor!.id) : 0;
        return sorted.slice(Math.max(start, 0), Math.max(start, 0) + args.take).map(strip);
      },
      async findFirst(args) {
        calls.push(args);
        const r = rows.find((x) => x.id === args.where.id && x.userId === args.where.userId);
        return r ? strip(r) : null;
      },
    },
  };
  return { db, calls };
}

// Mimics Prisma `select`: only the selected columns come back.
function strip(r: StoredRow): AnalysisViewRow {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(ANALYSIS_VIEW_SELECT)) out[k] = (r as unknown as Record<string, unknown>)[k];
  return out as unknown as AnalysisViewRow;
}

const stored = (id: string, userId: string, minute: number): StoredRow => ({
  ...row({ id, createdAt: new Date(Date.UTC(2026, 0, 1, 0, minute)) }),
  userId,
  creditCharged: true,
  metadata: { secret: 1 },
});

describe("toAnalysisView", () => {
  it("exposes exactly the public fields, with ISO dates", () => {
    const view = toAnalysisView({ ...row(), userId: "u1", creditCharged: true, metadata: {} } as AnalysisViewRow);
    expect(Object.keys(view).sort()).toEqual(
      [
        "id", "status", "type", "platform", "sourceUrl", "title", "output", "thumbnailUrl",
        "ingredients", "transcriptEnglish", "transcriptOtherLanguage", "failureReason",
        "createdAt", "completedAt",
      ].sort(),
    );
    expect(view.createdAt).toBe("2026-01-02T00:00:00.000Z");
    expect(view.completedAt).toBe("2026-01-02T00:01:00.000Z");
  });

  it("maps a pending Analysis with no Output", () => {
    const view = toAnalysisView(
      row({ status: "pending", title: null, output: null, ingredients: null, completedAt: null }),
    );
    expect(view).toMatchObject({ status: "pending", output: null, ingredients: null, completedAt: null });
  });

  it("narrows ingredients JSON, dropping malformed entries", () => {
    const view = toAnalysisView(
      row({ ingredients: [{ name: "a", quantity: "1", unit: "g" }, { name: 1 }, null, "x"] }),
    );
    expect(view.ingredients).toEqual([{ name: "a", quantity: "1", unit: "g" }]);
    expect(toAnalysisView(row({ ingredients: { not: "array" } })).ingredients).toBeNull();
  });
});

describe("listAnalysesForUser", () => {
  it("returns only the user's Analyses, newest first", async () => {
    const { db } = fakeDb([stored("old", "u1", 1), stored("new", "u1", 5), stored("other", "u2", 9)]);
    const page = await listAnalysesForUser(db, "u1");
    expect(page.items.map((i) => i.id)).toEqual(["new", "old"]);
    expect(page.nextCursor).toBeNull();
  });

  it("never leaks internal columns", async () => {
    const { db } = fakeDb([stored("a", "u1", 1)]);
    const [item] = (await listAnalysesForUser(db, "u1")).items;
    expect(item).not.toHaveProperty("userId");
    expect(item).not.toHaveProperty("creditCharged");
    expect(item).not.toHaveProperty("metadata");
  });

  it("paginates with a cursor and no duplicates or gaps", async () => {
    const { db } = fakeDb([1, 2, 3, 4, 5].map((m) => stored(`a${m}`, "u1", m)));
    const p1 = await listAnalysesForUser(db, "u1", { limit: 2 });
    expect(p1.items.map((i) => i.id)).toEqual(["a5", "a4"]);
    expect(p1.nextCursor).toBe("a3");
    const p2 = await listAnalysesForUser(db, "u1", { limit: 2, cursor: p1.nextCursor! });
    expect(p2.items.map((i) => i.id)).toEqual(["a3", "a2"]);
    const p3 = await listAnalysesForUser(db, "u1", { limit: 2, cursor: p2.nextCursor! });
    expect(p3.items.map((i) => i.id)).toEqual(["a1"]);
    expect(p3.nextCursor).toBeNull();
  });

  it("clamps the limit and defaults when absent", async () => {
    const { db, calls } = fakeDb([]);
    await listAnalysesForUser(db, "u1");
    await listAnalysesForUser(db, "u1", { limit: 0 });
    await listAnalysesForUser(db, "u1", { limit: 10_000 });
    await listAnalysesForUser(db, "u1", { limit: Number.NaN });
    expect((calls as { take: number }[]).map((c) => c.take)).toEqual([21, 2, 101, 21]);
  });

  it("scopes the query to the user in `where`", async () => {
    const { db, calls } = fakeDb([]);
    await listAnalysesForUser(db, "u1");
    expect((calls[0] as { where: unknown }).where).toEqual({ userId: "u1" });
  });
});

describe("getAnalysisForUser", () => {
  it("returns the view for the owner", async () => {
    const { db } = fakeDb([stored("a1", "u1", 1)]);
    expect((await getAnalysisForUser(db, "a1", "u1"))?.id).toBe("a1");
  });

  it("returns null for a non-owner and for a missing id", async () => {
    const { db } = fakeDb([stored("a1", "u1", 1)]);
    expect(await getAnalysisForUser(db, "a1", "u2")).toBeNull();
    expect(await getAnalysisForUser(db, "nope", "u1")).toBeNull();
  });
});
