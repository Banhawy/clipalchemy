import { describe, expect, it } from "vitest";
import type { AnalysisQueryDb, AnalysisViewRow } from "@clipalchemy/db";
import { getAnalysisResponse } from "./analysis-api";

const row = (over: Partial<AnalysisViewRow> = {}): AnalysisViewRow => ({
  id: "a1",
  status: "processing",
  type: "cooking",
  platform: "youtube",
  sourceUrl: "https://youtu.be/x",
  title: null,
  output: null,
  thumbnailUrl: null,
  ingredients: null,
  transcriptEnglish: null,
  transcriptOtherLanguage: null,
  failureReason: null,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  completedAt: null,
  ...over,
});

function db(owner: string, r = row()): AnalysisQueryDb {
  return {
    analysis: {
      async findMany() {
        return [];
      },
      async findFirst({ where }) {
        return where.id === r.id && where.userId === owner ? r : null;
      },
    },
  };
}

describe("getAnalysisResponse", () => {
  it("401 without a session user", async () => {
    for (const userId of [null, undefined, ""]) {
      expect(await getAnalysisResponse({ userId, id: "a1" }, { db: db("u1") })).toEqual({
        status: 401,
        body: { error: "unauthorized" },
      });
    }
  });

  it("404 for another user's Analysis (same as a missing one)", async () => {
    const other = await getAnalysisResponse({ userId: "u2", id: "a1" }, { db: db("u1") });
    const missing = await getAnalysisResponse({ userId: "u1", id: "nope" }, { db: db("u1") });
    expect(other).toEqual({ status: 404, body: { error: "not_found" } });
    expect(missing).toEqual(other);
  });

  it("200 with the public view for the owner", async () => {
    const res = await getAnalysisResponse({ userId: "u1", id: "a1" }, { db: db("u1") });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: "a1", status: "processing", createdAt: "2026-01-01T00:00:00.000Z" });
  });
});
