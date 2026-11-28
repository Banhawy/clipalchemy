import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@clipalchemy/db";
import { JobRequestSchema, type JobRequest } from "@clipalchemy/contract";
import { OUT_OF_CREDITS_MESSAGE } from "@clipalchemy/db";
import {
  QUEUE_FAILURE_REASON,
  startAnalysis,
  type CreateAnalysisData,
  type JobQueue,
  type PromptTemplateRow,
  type StartAnalysisDb,
  type StartAnalysisDeps,
} from "./start-analysis";

// Compile-time only: the real Prisma client must satisfy the injectable db interface.
export function _prismaSatisfiesStartAnalysisDb(prisma: PrismaClient): StartAnalysisDb {
  return prisma;
}

type Row = { id: string; userId: string; status: string; creditCharged: boolean; failureReason?: string | null };

function setup(opts: {
  user?: { credits: number; subscriptionStatus: string | null } | null;
  templates?: PromptTemplateRow[];
  enqueueError?: Error;
} = {}) {
  const rows: Row[] = [];
  const created: CreateAnalysisData[] = [];
  const enqueued: JobRequest[] = [];
  const templates = opts.templates ?? [];
  let nextId = 1;

  const db = {
    analysis: {
      async create({ data }: { data: CreateAnalysisData }) {
        created.push(data);
        const row: Row = { id: `an_${nextId++}`, userId: data.userId, status: "pending", creditCharged: false };
        rows.push(row);
        return { id: row.id };
      },
      async findUnique({ where }: { where: { id: string } }) {
        const r = rows.find((x) => x.id === where.id);
        return r ? { id: r.id, userId: r.userId, status: r.status, creditCharged: r.creditCharged } : null;
      },
      async updateMany({ where, data }: { where: { id: string; status: string }; data: Partial<Row> }) {
        const r = rows.find((x) => x.id === where.id && x.status === where.status);
        if (!r) return { count: 0 };
        Object.assign(r, data);
        return { count: 1 };
      },
      async update() {
        return {};
      },
    },
    user: {
      async findUnique() {
        return null;
      },
      async updateMany() {
        return { count: 0 };
      },
    },
    promptTemplate: {
      async findUnique({ where }: { where: { id: string } }) {
        return templates.find((t) => t.id === where.id) ?? null;
      },
    },
    async $transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      return fn(db);
    },
  } as unknown as StartAnalysisDb;

  const queue: JobQueue = {
    async enqueue(job) {
      if (opts.enqueueError) throw opts.enqueueError;
      enqueued.push(job);
    },
  };

  const user = opts.user === undefined ? { credits: 3, subscriptionStatus: null } : opts.user;
  const deps: StartAnalysisDeps = {
    db,
    queue,
    getUser: async () => user,
    logError: () => {},
  };
  return { deps, rows, created, enqueued };
}

const URL = "https://www.instagram.com/reel/abc123/";
const ok = (type = "cooking", extra: Record<string, unknown> = {}) => ({
  userId: "u1",
  input: { url: URL, type, ...extra },
});

const template = (over: Partial<PromptTemplateRow> = {}): PromptTemplateRow => ({
  id: "tpl1",
  name: "Summarise",
  prompt: "Summarise this video",
  customCategoryId: "cat1",
  customCategory: { userId: "u1" },
  ...over,
});

describe("startAnalysis", () => {
  it("happy path: creates a pending row and enqueues exactly the right JobRequest", async () => {
    const { deps, rows, created, enqueued } = setup();
    const result = await startAnalysis(ok("cooking"), deps);

    expect(result).toEqual({ ok: true, analysisId: "an_1" });
    expect(created).toEqual([{ userId: "u1", sourceUrl: URL, platform: "instagram", type: "cooking" }]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe("pending");
    expect(enqueued).toEqual([
      { analysisId: "an_1", videoUrl: URL, platform: "instagram", type: "cooking" },
    ]);
    expect(JobRequestSchema.safeParse(enqueued[0]).success).toBe(true);
  });

  it("detects the platform from the URL (face-masks / youtube)", async () => {
    const { deps, enqueued } = setup();
    await startAnalysis(
      { userId: "u1", input: { url: "https://youtu.be/dQw4w9WgXcQ", type: "face-masks" } },
      deps,
    );
    expect(enqueued[0]).toMatchObject({ platform: "youtube", type: "face-masks" });
  });

  it("ignores category/template ids for built-in types", async () => {
    const { deps, created, enqueued } = setup();
    await startAnalysis(ok("cooking", { customCategoryId: "cat1", promptTemplateId: "tpl1" }), deps);
    expect(created[0]).not.toHaveProperty("customCategoryId");
    expect(created[0]).not.toHaveProperty("promptTemplateId");
    expect(enqueued[0]).not.toHaveProperty("promptTemplate");
  });

  it("rejects invalid input without side effects", async () => {
    const { deps, rows, enqueued } = setup();
    for (const input of [{}, { url: "nope", type: "cooking" }, { url: URL, type: "bogus" }]) {
      const r = await startAnalysis({ userId: "u1", input }, deps);
      expect(r).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    }
    expect(rows).toHaveLength(0);
    expect(enqueued).toHaveLength(0);
  });

  it("rejects diy as Coming Soon", async () => {
    const { deps, rows, enqueued } = setup();
    const r = await startAnalysis(ok("diy"), deps);
    expect(r).toMatchObject({ ok: false, error: { code: "diy_unavailable" } });
    expect(r.ok === false && r.error.message).toMatch(/coming soon/i);
    expect(rows).toHaveLength(0);
    expect(enqueued).toHaveLength(0);
  });

  it("rejects an unsupported platform with a clear message", async () => {
    const { deps, rows, enqueued } = setup();
    const r = await startAnalysis(
      { userId: "u1", input: { url: "https://vimeo.com/123", type: "cooking" } },
      deps,
    );
    expect(r).toMatchObject({ ok: false, error: { code: "unsupported_platform" } });
    expect(r.ok === false && r.error.message).toMatch(/isn't supported/i);
    expect(rows).toHaveLength(0);
    expect(enqueued).toHaveLength(0);
  });

  it("denies out-of-credits users and creates no row", async () => {
    const { deps, rows, enqueued } = setup({ user: { credits: 0, subscriptionStatus: null } });
    const r = await startAnalysis(ok(), deps);
    expect(r).toEqual({ ok: false, error: { code: "out_of_credits", message: OUT_OF_CREDITS_MESSAGE } });
    expect(rows).toHaveLength(0);
    expect(enqueued).toHaveLength(0);
  });

  it("allows a subscribed user with 0 credits", async () => {
    const { deps, enqueued } = setup({ user: { credits: 0, subscriptionStatus: "active" } });
    expect(await startAnalysis(ok(), deps)).toMatchObject({ ok: true });
    expect(enqueued).toHaveLength(1);
  });

  it("fails cleanly when the user row is gone", async () => {
    const { deps, rows } = setup({ user: null });
    expect(await startAnalysis(ok(), deps)).toMatchObject({ ok: false, error: { code: "user_not_found" } });
    expect(rows).toHaveLength(0);
  });

  describe("custom", () => {
    it("uses the caller's own Prompt Template and records its ids", async () => {
      const { deps, created, enqueued } = setup({ templates: [template()] });
      const r = await startAnalysis(ok("custom", { promptTemplateId: "tpl1" }), deps);
      expect(r).toMatchObject({ ok: true });
      expect(created[0]).toMatchObject({ type: "custom", customCategoryId: "cat1", promptTemplateId: "tpl1" });
      expect(enqueued[0]).toMatchObject({
        type: "custom",
        promptTemplate: { name: "Summarise", prompt: "Summarise this video" },
      });
      expect(JobRequestSchema.safeParse(enqueued[0]).success).toBe(true);
    });

    it("rejects another user's Prompt Template (no row, nothing enqueued)", async () => {
      const { deps, rows, enqueued } = setup({
        templates: [template({ customCategory: { userId: "someone-else" } })],
      });
      const r = await startAnalysis(ok("custom", { promptTemplateId: "tpl1" }), deps);
      expect(r).toMatchObject({ ok: false, error: { code: "invalid_prompt_template" } });
      expect(rows).toHaveLength(0);
      expect(enqueued).toHaveLength(0);
    });

    it("user B cannot run user A's template even with A's matching category id, and the refusal is identical to 'missing'", async () => {
      const { deps, rows, enqueued } = setup({ templates: [template({ customCategory: { userId: "userA" } })] });
      const asB = { userId: "userB", input: { url: URL, type: "custom", promptTemplateId: "tpl1", customCategoryId: "cat1" } };
      const refused = await startAnalysis(asB, deps);
      const missing = await startAnalysis(
        { userId: "userB", input: { url: URL, type: "custom", promptTemplateId: "nope" } },
        deps,
      );
      expect(refused).toMatchObject({ ok: false, error: { code: "invalid_prompt_template" } });
      expect(refused).toEqual(missing);
      expect(rows).toHaveLength(0);
      expect(enqueued).toHaveLength(0);
    });

    it("rejects a missing template id, an unknown template, and a mismatched category", async () => {
      const { deps, rows } = setup({ templates: [template()] });
      for (const extra of [{}, { promptTemplateId: "nope" }, { promptTemplateId: "tpl1", customCategoryId: "other" }]) {
        const r = await startAnalysis(ok("custom", extra), deps);
        expect(r).toMatchObject({ ok: false, error: { code: "invalid_prompt_template" } });
      }
      expect(rows).toHaveLength(0);
    });

    it("rejects a template whose prompt is blank", async () => {
      const { deps, rows } = setup({ templates: [template({ prompt: "   " })] });
      const r = await startAnalysis(ok("custom", { promptTemplateId: "tpl1" }), deps);
      expect(r).toMatchObject({ ok: false, error: { code: "invalid_prompt_template" } });
      expect(rows).toHaveLength(0);
    });
  });

  it("marks the row failed and returns an error when the enqueue throws", async () => {
    const { deps, rows } = setup({ enqueueError: new Error("qstash down") });
    const r = await startAnalysis(ok(), deps);
    expect(r).toMatchObject({ ok: false, error: { code: "enqueue_failed" } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "failed", failureReason: QUEUE_FAILURE_REASON });
  });

  it("still returns the enqueue error if marking failed also throws", async () => {
    const { deps } = setup({ enqueueError: new Error("qstash down") });
    deps.db.analysis.findUnique = async () => {
      throw new Error("db down");
    };
    expect(await startAnalysis(ok(), deps)).toMatchObject({ ok: false, error: { code: "enqueue_failed" } });
  });
});
