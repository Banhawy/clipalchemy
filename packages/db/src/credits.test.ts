import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import {
  OUT_OF_CREDITS_MESSAGE,
  completeAnalysis,
  evaluateCreditGate,
  failAnalysis,
  markProcessing,
  planCreditCharge,
  type AnalysisDb,
  type AnalysisTx,
  type AnalysisUpdateData,
  type CompleteAnalysisInput,
} from "./credits";
import { IllegalTransitionError, type AnalysisStatus } from "./status";
import { SUBSCRIPTION_STATUSES, isSubscribed } from "./subscription";

// Compile-time only: the real Prisma client must satisfy the injectable interface.
export function _prismaSatisfiesAnalysisDb(prisma: PrismaClient): AnalysisDb {
  return prisma;
}

// ---------------------------------------------------------------------------
// isSubscribed / evaluateCreditGate
// ---------------------------------------------------------------------------

describe("isSubscribed", () => {
  it.each([
    ["active", true],
    ["cancel_at_period_end", true],
    ["past_due", false],
    ["deleted", false],
    [null, false],
    ["", false],
    ["trialing", false],
    ["ACTIVE", false],
  ])("%s -> %s", (subscriptionStatus, expected) => {
    expect(isSubscribed({ subscriptionStatus })).toBe(expected);
  });
});

describe("evaluateCreditGate", () => {
  const user = (credits: number, subscriptionStatus: string | null) => ({ credits, subscriptionStatus });

  it("allows non-subscribed users with credits", () => {
    expect(evaluateCreditGate(user(1, null))).toEqual({ allowed: true });
    expect(evaluateCreditGate(user(3, "deleted"))).toEqual({ allowed: true });
  });

  it("blocks non-subscribed users with zero or negative credits, with a clear message", () => {
    for (const credits of [0, -1, -100]) {
      expect(evaluateCreditGate(user(credits, null))).toEqual({
        allowed: false,
        reason: "out_of_credits",
        message: OUT_OF_CREDITS_MESSAGE,
      });
    }
    expect(OUT_OF_CREDITS_MESSAGE).toMatch(/out of credits/i);
  });

  it.each(SUBSCRIPTION_STATUSES.map((s) => [s, s === "active" || s === "cancel_at_period_end"] as const))(
    "subscription status %s with 0 credits -> allowed=%s",
    (status, subscribed) => {
      expect(evaluateCreditGate(user(0, status)).allowed).toBe(subscribed);
    },
  );

  it("never blocks subscribed users, even at negative credits", () => {
    expect(evaluateCreditGate(user(-5, "active"))).toEqual({ allowed: true });
    expect(evaluateCreditGate(user(0, "cancel_at_period_end"))).toEqual({ allowed: true });
  });

  it("blocks past_due users who are out of credits, allows them while they still have some", () => {
    expect(evaluateCreditGate(user(0, "past_due")).allowed).toBe(false);
    expect(evaluateCreditGate(user(2, "past_due")).allowed).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// planCreditCharge
// ---------------------------------------------------------------------------

describe("planCreditCharge", () => {
  const base = {
    user: { credits: 3, subscriptionStatus: null as string | null },
    analysis: { status: "complete" as AnalysisStatus, creditCharged: false },
    cached: false,
  };

  it("charges exactly once for a genuinely completed Analysis of a non-subscribed user", () => {
    expect(planCreditCharge(base)).toEqual({ charge: true });
  });

  it("never charges a cache hit (PRD story 28)", () => {
    expect(planCreditCharge({ ...base, cached: true })).toEqual({ charge: false, reason: "cache_hit" });
  });

  it("never charges a failed Analysis", () => {
    expect(planCreditCharge({ ...base, analysis: { status: "failed", creditCharged: false } })).toEqual({
      charge: false,
      reason: "failed",
    });
  });

  it.each(["pending", "processing"] as const)("never charges a %s Analysis", (status) => {
    expect(planCreditCharge({ ...base, analysis: { status, creditCharged: false } })).toEqual({
      charge: false,
      reason: "not_complete",
    });
  });

  it("never charges twice", () => {
    expect(planCreditCharge({ ...base, analysis: { status: "complete", creditCharged: true } })).toEqual({
      charge: false,
      reason: "already_charged",
    });
  });

  it.each(["active", "cancel_at_period_end"])("never charges a %s subscriber", (subscriptionStatus) => {
    expect(planCreditCharge({ ...base, user: { credits: 3, subscriptionStatus } })).toEqual({
      charge: false,
      reason: "subscribed",
    });
  });

  it("charges past_due / deleted users like non-subscribers", () => {
    for (const subscriptionStatus of ["past_due", "deleted"]) {
      expect(planCreditCharge({ ...base, user: { credits: 1, subscriptionStatus } })).toEqual({ charge: true });
    }
  });

  it("does not charge when there is no credit left to take (balance never negative)", () => {
    for (const credits of [0, -2]) {
      expect(planCreditCharge({ ...base, user: { credits, subscriptionStatus: null } })).toEqual({
        charge: false,
        reason: "no_credits",
      });
    }
  });
});

// ---------------------------------------------------------------------------
// In-memory fake client
// ---------------------------------------------------------------------------

interface FakeAnalysis extends AnalysisUpdateData {
  id: string;
  userId: string;
  status: AnalysisStatus;
  creditCharged: boolean;
}
interface FakeUser {
  id: string;
  credits: number;
  subscriptionStatus: string | null;
}

/**
 * Deliberately NOT serialising transactions and yielding between read and write, so the
 * tests prove the guards (guarded updateMany) rather than relying on a lock. Transaction
 * rollback is emulated by snapshot-and-restore on throw.
 */
function createFakeDb(seed: { analyses: FakeAnalysis[]; users: FakeUser[] }) {
  const analyses = new Map(seed.analyses.map((a) => [a.id, { ...a }]));
  const users = new Map(seed.users.map((u) => [u.id, { ...u }]));
  const yieldTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  const tx: AnalysisTx = {
    analysis: {
      async findUnique({ where }) {
        await yieldTurn();
        const a = analyses.get(where.id);
        return a ? { id: a.id, userId: a.userId, status: a.status, creditCharged: a.creditCharged } : null;
      },
      async updateMany({ where, data }) {
        const a = analyses.get(where.id);
        if (!a || a.status !== where.status) return { count: 0 };
        Object.assign(a, data);
        return { count: 1 };
      },
      async update({ where, data }) {
        const a = analyses.get(where.id);
        if (!a) throw new Error("not found");
        Object.assign(a, data);
        return a;
      },
    },
    user: {
      async findUnique({ where }) {
        await yieldTurn();
        const u = users.get(where.id);
        return u ? { credits: u.credits, subscriptionStatus: u.subscriptionStatus } : null;
      },
      async updateMany({ where, data }) {
        const u = users.get(where.id);
        if (!u || !(u.credits > where.credits.gt)) return { count: 0 };
        u.credits -= data.credits.decrement;
        return { count: 1 };
      },
    },
  };

  let failNextUserUpdate = false;
  const db: AnalysisDb = {
    ...tx,
    async $transaction(fn) {
      const snapshot = {
        analyses: new Map([...analyses].map(([k, v]) => [k, { ...v }])),
        users: new Map([...users].map(([k, v]) => [k, { ...v }])),
      };
      try {
        return await fn(
          failNextUserUpdate
            ? {
                ...tx,
                user: {
                  ...tx.user,
                  updateMany: async () => {
                    failNextUserUpdate = false;
                    throw new Error("db exploded");
                  },
                },
              }
            : tx,
        );
      } catch (err) {
        analyses.clear();
        snapshot.analyses.forEach((v, k) => analyses.set(k, v));
        users.clear();
        snapshot.users.forEach((v, k) => users.set(k, v));
        throw err;
      }
    },
  };

  return {
    db,
    analysis: (id: string) => analyses.get(id)!,
    user: (id: string) => users.get(id)!,
    failNextCharge: () => {
      failNextUserUpdate = true;
    },
  };
}

const analysisSeed = (over: Partial<FakeAnalysis> = {}): FakeAnalysis => ({
  id: "a1",
  userId: "u1",
  status: "processing",
  creditCharged: false,
  ...over,
});
const userSeed = (over: Partial<FakeUser> = {}): FakeUser => ({
  id: "u1",
  credits: 3,
  subscriptionStatus: null,
  ...over,
});
const result = (over: Partial<CompleteAnalysisInput> = {}): CompleteAnalysisInput => ({
  title: "Pancakes",
  output: "# Pancakes",
  cached: false,
  thumbnailUrl: "https://blob.example/t.jpg",
  videoUrl: "https://blob.example/v.mp4",
  mimeType: "video/mp4",
  ingredients: [{ name: "flour", quantity: "2", unit: "cups" }],
  transcriptEnglish: "hello",
  metadata: { cached: false, model: "gemini-2.5-flash-lite" },
  ...over,
});

// ---------------------------------------------------------------------------
// completeAnalysis
// ---------------------------------------------------------------------------

describe("completeAnalysis", () => {
  it("completes, persists the Output, and charges exactly one credit", async () => {
    const f = createFakeDb({ analyses: [analysisSeed()], users: [userSeed({ credits: 3 })] });
    const completedAt = new Date("2026-01-01T00:00:00Z");
    const res = await completeAnalysis(f.db, "a1", result({ completedAt }));

    expect(res).toEqual({ outcome: "completed", charged: true, chargeDecision: { charge: true } });
    expect(f.user("u1").credits).toBe(2);
    expect(f.analysis("a1")).toMatchObject({
      status: "complete",
      creditCharged: true,
      completedAt,
      title: "Pancakes",
      output: "# Pancakes",
      thumbnailUrl: "https://blob.example/t.jpg",
      videoUrl: "https://blob.example/v.mp4",
      mimeType: "video/mp4",
      hasThumbnail: true,
      ingredients: [{ name: "flour", quantity: "2", unit: "cups" }],
      transcriptEnglish: "hello",
      metadata: { cached: false, model: "gemini-2.5-flash-lite" },
    });
  });

  it("a retried delivery does not charge again and does not throw", async () => {
    const f = createFakeDb({ analyses: [analysisSeed()], users: [userSeed({ credits: 3 })] });
    await completeAnalysis(f.db, "a1", result());
    const retry = await completeAnalysis(f.db, "a1", result({ title: "Different" }));

    expect(retry).toEqual({ outcome: "already_complete", charged: false });
    expect(f.user("u1").credits).toBe(2);
    expect(f.analysis("a1").title).toBe("Pancakes"); // retry did not overwrite
  });

  it("concurrent deliveries of the same completion charge exactly once", async () => {
    const f = createFakeDb({ analyses: [analysisSeed()], users: [userSeed({ credits: 3 })] });
    const results = await Promise.all([
      completeAnalysis(f.db, "a1", result()),
      completeAnalysis(f.db, "a1", result()),
      completeAnalysis(f.db, "a1", result()),
    ]);

    expect(f.user("u1").credits).toBe(2);
    expect(results.filter((r) => r.outcome === "completed")).toHaveLength(1);
    expect(results.filter((r) => r.outcome === "already_complete")).toHaveLength(2);
    expect(results.filter((r) => "charged" in r && r.charged)).toHaveLength(1);
  });

  it("does not charge a cache hit (flag)", async () => {
    const f = createFakeDb({ analyses: [analysisSeed()], users: [userSeed({ credits: 3 })] });
    const res = await completeAnalysis(f.db, "a1", result({ cached: true }));

    expect(res).toMatchObject({ outcome: "completed", charged: false, chargeDecision: { reason: "cache_hit" } });
    expect(f.user("u1").credits).toBe(3);
    expect(f.analysis("a1")).toMatchObject({ status: "complete", creditCharged: false });
  });

  it("does not charge when only metadata.cached says cache hit (fail-safe)", async () => {
    const f = createFakeDb({ analyses: [analysisSeed()], users: [userSeed({ credits: 3 })] });
    const res = await completeAnalysis(f.db, "a1", result({ cached: false, metadata: { cached: true } }));

    expect(res).toMatchObject({ charged: false, chargeDecision: { reason: "cache_hit" } });
    expect(f.user("u1").credits).toBe(3);
  });

  it.each(["active", "cancel_at_period_end"])("does not charge a %s subscriber", async (subscriptionStatus) => {
    const f = createFakeDb({ analyses: [analysisSeed()], users: [userSeed({ credits: 0, subscriptionStatus })] });
    const res = await completeAnalysis(f.db, "a1", result());

    expect(res).toMatchObject({ outcome: "completed", charged: false, chargeDecision: { reason: "subscribed" } });
    expect(f.user("u1").credits).toBe(0);
    expect(f.analysis("a1").creditCharged).toBe(false);
  });

  it("floors credits at 0: a user with no credit left completes for free, never negative", async () => {
    const f = createFakeDb({ analyses: [analysisSeed()], users: [userSeed({ credits: 0 })] });
    const res = await completeAnalysis(f.db, "a1", result());

    expect(res).toMatchObject({ outcome: "completed", charged: false, chargeDecision: { reason: "no_credits" } });
    expect(f.user("u1").credits).toBe(0);
    expect(f.analysis("a1")).toMatchObject({ status: "complete", creditCharged: false });
  });

  it("two Analyses racing for one last credit never drive the balance negative", async () => {
    const f = createFakeDb({
      analyses: [analysisSeed({ id: "a1" }), analysisSeed({ id: "a2" })],
      users: [userSeed({ credits: 1 })],
    });
    const [r1, r2] = await Promise.all([
      completeAnalysis(f.db, "a1", result()),
      completeAnalysis(f.db, "a2", result()),
    ]);

    expect(f.user("u1").credits).toBe(0);
    expect([r1, r2].filter((r) => "charged" in r && r.charged)).toHaveLength(1);
    expect([f.analysis("a1").creditCharged, f.analysis("a2").creditCharged].filter(Boolean)).toHaveLength(1);
  });

  it("is atomic: if the charge blows up, the Analysis is not left complete and nothing is charged", async () => {
    const f = createFakeDb({ analyses: [analysisSeed()], users: [userSeed({ credits: 3 })] });
    f.failNextCharge();
    await expect(completeAnalysis(f.db, "a1", result())).rejects.toThrow("db exploded");

    expect(f.analysis("a1")).toMatchObject({ status: "processing", creditCharged: false });
    expect(f.user("u1").credits).toBe(3);

    // The queue retry then succeeds and charges once.
    await completeAnalysis(f.db, "a1", result());
    expect(f.user("u1").credits).toBe(2);
  });

  it("surfaces an illegal transition from failed as IllegalTransitionError, without charging", async () => {
    const f = createFakeDb({ analyses: [analysisSeed({ status: "failed" })], users: [userSeed()] });
    const err = await completeAnalysis(f.db, "a1", result()).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(IllegalTransitionError);
    expect(err).toMatchObject({ from: "failed", event: "succeed" });
    expect(f.user("u1").credits).toBe(3);
    expect(f.analysis("a1").status).toBe("failed");
  });

  it("surfaces an illegal transition from pending (worker forgot markProcessing)", async () => {
    const f = createFakeDb({ analyses: [analysisSeed({ status: "pending" })], users: [userSeed()] });
    await expect(completeAnalysis(f.db, "a1", result())).rejects.toBeInstanceOf(IllegalTransitionError);
    expect(f.user("u1").credits).toBe(3);
  });

  it("returns not_found for an unknown Analysis", async () => {
    const f = createFakeDb({ analyses: [], users: [userSeed()] });
    expect(await completeAnalysis(f.db, "nope", result())).toEqual({ outcome: "not_found" });
  });

  it("an already-charged Analysis (creditCharged) is never charged again", async () => {
    const f = createFakeDb({
      analyses: [analysisSeed({ creditCharged: true })],
      users: [userSeed({ credits: 3 })],
    });
    const res = await completeAnalysis(f.db, "a1", result());
    expect(res).toMatchObject({ charged: false, chargeDecision: { reason: "already_charged" } });
    expect(f.user("u1").credits).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// failAnalysis / markProcessing
// ---------------------------------------------------------------------------

describe("failAnalysis", () => {
  it.each(["pending", "processing"] as const)("fails a %s Analysis with a reason and never charges", async (status) => {
    const f = createFakeDb({ analyses: [analysisSeed({ status })], users: [userSeed({ credits: 3 })] });
    expect(await failAnalysis(f.db, "a1", "download_failed: 404")).toEqual({ outcome: "failed" });
    expect(f.analysis("a1")).toMatchObject({
      status: "failed",
      failureReason: "download_failed: 404",
      creditCharged: false,
    });
    expect(f.user("u1").credits).toBe(3);
  });

  it("stores failure metadata when given, and leaves metadata alone when not", async () => {
    const withMeta = createFakeDb({ analyses: [analysisSeed({ status: "processing" })], users: [userSeed()] });
    await failAnalysis(withMeta.db, "a1", "blocked", { metadata: { failureCode: "platform_blocked", failureCategory: "blocked" } });
    expect(withMeta.analysis("a1")).toMatchObject({
      status: "failed",
      metadata: { failureCode: "platform_blocked", failureCategory: "blocked" },
    });

    const without = createFakeDb({ analyses: [analysisSeed({ status: "processing", metadata: { keep: true } })], users: [userSeed()] });
    await failAnalysis(without.db, "a1", "x");
    expect(without.analysis("a1").metadata).toEqual({ keep: true });
  });

  it("is idempotent and never downgrades a completed Analysis", async () => {
    const f = createFakeDb({ analyses: [analysisSeed({ status: "complete" })], users: [userSeed()] });
    expect(await failAnalysis(f.db, "a1", "late")).toEqual({ outcome: "already_terminal", status: "complete" });
    expect(f.analysis("a1").status).toBe("complete");

    const g = createFakeDb({ analyses: [analysisSeed({ status: "failed" })], users: [userSeed()] });
    expect(await failAnalysis(g.db, "a1", "again")).toEqual({ outcome: "already_terminal", status: "failed" });
  });

  it("returns not_found for an unknown Analysis", async () => {
    const f = createFakeDb({ analyses: [], users: [] });
    expect(await failAnalysis(f.db, "nope", "x")).toEqual({ outcome: "not_found" });
  });
});

describe("markProcessing", () => {
  it("moves pending -> processing", async () => {
    const f = createFakeDb({ analyses: [analysisSeed({ status: "pending" })], users: [userSeed()] });
    expect(await markProcessing(f.db, "a1")).toEqual({ outcome: "started" });
    expect(f.analysis("a1").status).toBe("processing");
  });

  it("is idempotent for a retried in-flight job and reports terminal states", async () => {
    const f = createFakeDb({ analyses: [analysisSeed({ status: "processing" })], users: [userSeed()] });
    expect(await markProcessing(f.db, "a1")).toEqual({ outcome: "already_processing" });

    for (const status of ["complete", "failed"] as const) {
      const g = createFakeDb({ analyses: [analysisSeed({ status })], users: [userSeed()] });
      expect(await markProcessing(g.db, "a1")).toEqual({ outcome: "already_terminal", status });
    }
  });

  it("returns not_found for an unknown Analysis", async () => {
    const f = createFakeDb({ analyses: [], users: [] });
    expect(await markProcessing(f.db, "nope")).toEqual({ outcome: "not_found" });
  });

  it("concurrent starts: exactly one starts, the other sees processing", async () => {
    const f = createFakeDb({ analyses: [analysisSeed({ status: "pending" })], users: [userSeed()] });
    const rs = await Promise.all([markProcessing(f.db, "a1"), markProcessing(f.db, "a1")]);
    expect(rs.map((r) => r.outcome).sort()).toEqual(["already_processing", "started"]);
  });
});
