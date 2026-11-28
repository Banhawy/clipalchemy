import type { AnalysisDb, AnalysisRow, AnalysisUpdateData } from "@clipalchemy/db";
import { vi } from "vitest";
import type { Logger } from "./handler";

export type FakeAnalysis = AnalysisRow & Omit<AnalysisUpdateData, "status" | "creditCharged">;

/**
 * In-memory `AnalysisDb` (the injectable client `markProcessing` / `completeAnalysis` /
 * `failAnalysis` run against), so handler tests exercise the REAL lifecycle logic with no DB.
 */
export function createFakeDb(seed: { analyses?: FakeAnalysis[]; users?: Record<string, { credits: number }> } = {}) {
  const analyses = new Map<string, FakeAnalysis>((seed.analyses ?? []).map((a) => [a.id, { ...a }]));
  const users = new Map(
    Object.entries(seed.users ?? {}).map(([id, u]) => [id, { credits: u.credits, subscriptionStatus: null as string | null }]),
  );
  const state = { down: false, queries: 0, writes: 0 };

  const guard = () => {
    state.queries += 1;
    if (state.down) throw new Error("connect ECONNREFUSED db.internal:5432");
  };

  const db: AnalysisDb = {
    analysis: {
      async findUnique({ where }) {
        guard();
        const row = analyses.get(where.id);
        return row ? { id: row.id, userId: row.userId, status: row.status, creditCharged: row.creditCharged } : null;
      },
      async updateMany({ where, data }) {
        guard();
        const row = analyses.get(where.id);
        if (!row || row.status !== where.status) return { count: 0 };
        state.writes += 1;
        Object.assign(row, data);
        return { count: 1 };
      },
      async update({ where, data }) {
        guard();
        state.writes += 1;
        Object.assign(analyses.get(where.id) ?? {}, data);
        return {};
      },
    },
    user: {
      async findUnique({ where }) {
        guard();
        return users.get(where.id) ?? null;
      },
      async updateMany({ where, data }) {
        guard();
        const user = users.get(where.id);
        if (!user || user.credits <= where.credits.gt) return { count: 0 };
        state.writes += 1;
        user.credits -= data.credits.decrement;
        return { count: 1 };
      },
    },
    $transaction: (fn) => fn(db),
  };

  return {
    db,
    state,
    analysis: (id: string) => analyses.get(id),
    credits: (userId: string) => users.get(userId)?.credits,
  };
}

export function pendingAnalysis(overrides: Partial<FakeAnalysis> = {}): FakeAnalysis {
  return { id: "an_123", userId: "u1", status: "pending", creditCharged: false, ...overrides };
}

export function createFakeLogger(): Logger & { info: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> } {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}
