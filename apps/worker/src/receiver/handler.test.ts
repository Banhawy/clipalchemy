import { buildJobFailure, buildJobRequest, buildJobSuccess, type JobFailureCode, type JobResult } from "@clipalchemy/contract";
import { describe, expect, it, vi } from "vitest";
import {
  INTERNAL_FAILURE_REASON,
  INVALID_RESULT_REASON,
  createJobHandler,
  type JobHandlerRequest,
} from "./handler";
import { createStubProcessor, type Processor } from "./stub-processor";
import { createFakeDb, createFakeLogger, pendingAnalysis, type FakeAnalysis } from "./test-utils";

function setup(opts: {
  analyses?: FakeAnalysis[];
  credits?: number;
  verified?: boolean;
  processor?: Processor;
} = {}) {
  const fake = createFakeDb({
    analyses: opts.analyses ?? [pendingAnalysis()],
    users: { u1: { credits: opts.credits ?? 3 } },
  });
  const verify = vi.fn<(input: { rawBody: string; signature: string }) => Promise<boolean>>(
    async () => opts.verified ?? true,
  );
  const processor = vi.fn<Processor>(opts.processor ?? (async (job) => buildJobSuccess({ analysisId: job.analysisId })));
  const log = createFakeLogger();
  const handle = createJobHandler({ verify, db: fake.db, processor, log });
  return { handle, fake, verify, processor, log };
}

function post(overrides: Partial<JobHandlerRequest> = {}, job: unknown = buildJobRequest()): JobHandlerRequest {
  return {
    method: "POST",
    path: "/jobs",
    headers: { "upstash-signature": "valid.jwt" },
    rawBody: JSON.stringify(job),
    ...overrides,
  };
}

describe("routing", () => {
  it("404s unknown paths", async () => {
    const { handle } = setup();
    expect((await handle(post({ path: "/nope" }))).status).toBe(404);
  });

  it("405s non-POST on /jobs with an Allow header", async () => {
    const { handle } = setup();
    const res = await handle(post({ method: "GET" }));
    expect(res.status).toBe(405);
    expect(res.headers?.allow).toBe("POST");
  });

  it("ignores a query string on the path", async () => {
    const { handle } = setup();
    expect((await handle(post({ path: "/jobs?x=1" }))).status).toBe(200);
  });
});

describe("authentication", () => {
  it("401s a request with no signature header and never touches the DB, verifier or processor", async () => {
    const { handle, fake, verify, processor } = setup();
    const res = await handle(post({ headers: {} }));
    expect(res.status).toBe(401);
    expect(verify).not.toHaveBeenCalled();
    expect(processor).not.toHaveBeenCalled();
    expect(fake.state.queries).toBe(0);
  });

  it("401s an invalid signature with no side effects", async () => {
    const { handle, fake, processor } = setup({ verified: false });
    const res = await handle(post());
    expect(res.status).toBe(401);
    expect(processor).not.toHaveBeenCalled();
    expect(fake.state.queries).toBe(0);
    expect(fake.analysis("an_123")?.status).toBe("pending");
  });

  it("verifies against the raw body string, untouched", async () => {
    const { handle, verify } = setup();
    const rawBody = `{ "analysisId":"an_123", "videoUrl":"https://www.instagram.com/reel/x/",\n "platform":"instagram","type":"cooking" }`;
    await handle(post({ rawBody }));
    expect(verify).toHaveBeenCalledWith({ rawBody, signature: "valid.jwt" });
  });

  it("fails closed with 500 (no side effects) when the verifier itself breaks", async () => {
    const { handle, fake, processor, verify } = setup();
    verify.mockRejectedValueOnce(new Error("No signing keys available"));
    const res = await handle(post());
    expect(res.status).toBe(500);
    expect(processor).not.toHaveBeenCalled();
    expect(fake.state.queries).toBe(0);
  });
});

describe("payload validation", () => {
  it("400s non-JSON bodies", async () => {
    const { handle, fake } = setup();
    const res = await handle(post({ rawBody: "{not json" }));
    expect(res.status).toBe(400);
    expect(res.headers?.["upstash-nonretryable-error"]).toBe("true");
    expect(fake.state.queries).toBe(0);
  });

  it("400s bodies that fail JobRequestSchema, listing issues", async () => {
    const { handle, fake, processor } = setup();
    const res = await handle(post({}, { analysisId: "an_123", videoUrl: "nope", platform: "myspace", type: "cooking" }));
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("invalid_job");
    expect(JSON.stringify(res.body.issues)).toContain("videoUrl");
    expect(processor).not.toHaveBeenCalled();
    expect(fake.state.queries).toBe(0);
  });

  it("400s a custom job without a promptTemplate", async () => {
    const { handle } = setup();
    expect((await handle(post({}, buildJobRequest({ type: "custom" })))).status).toBe(400);
  });
});

describe("lifecycle", () => {
  it("discards a job for an unknown Analysis with a non-retryable 422", async () => {
    const { handle, processor, log } = setup({ analyses: [] });
    const res = await handle(post());
    expect(res.status).toBe(422);
    expect(res.headers?.["upstash-nonretryable-error"]).toBe("true");
    expect(processor).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalled();
  });

  it.each(["complete", "failed"] as const)("is a 200 no-op for an already-%s Analysis", async (status) => {
    const { handle, fake, processor } = setup({ analyses: [pendingAnalysis({ status })] });
    const res = await handle(post());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ outcome: "already_terminal", status });
    expect(processor).not.toHaveBeenCalled();
    expect(fake.state.writes).toBe(0);
  });

  it("happy path: pending → processing → complete, writing the Output and charging once", async () => {
    const seen: string[] = [];
    const { handle, fake } = setup({
      processor: async (job) => {
        seen.push(fake.analysis(job.analysisId)?.status ?? "missing"); // observed mid-flight
        return buildJobSuccess({ analysisId: job.analysisId });
      },
    });
    const res = await handle(post());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, outcome: "completed" });
    expect(seen).toEqual(["processing"]);

    const row = fake.analysis("an_123");
    expect(row).toMatchObject({
      status: "complete",
      title: "Garlic Butter Pasta",
      output: "# Garlic Butter Pasta\n\n1. Boil pasta.",
      thumbnailUrl: "https://example.com/thumb.jpg",
      videoUrl: "https://example.com/video.mp4",
      mimeType: "video/mp4",
      hasThumbnail: true,
      ingredients: [{ name: "Pasta", quantity: "200", unit: "g" }],
      creditCharged: true,
    });
    expect(row?.metadata).toMatchObject({ cached: false, model: "gemini-2.5-flash-lite" });
    expect(fake.credits("u1")).toBe(2);
  });

  it("does not charge for a cached result", async () => {
    const { handle, fake } = setup({
      processor: async (job) =>
        buildJobSuccess({
          analysisId: job.analysisId,
          metadata: { cached: true, model: "m", processedAt: "2026-01-01T00:00:00.000Z" },
        }),
    });
    await handle(post());
    expect(fake.analysis("an_123")).toMatchObject({ status: "complete", creditCharged: false });
    expect(fake.credits("u1")).toBe(3);
  });

  it("a stub-processor run produces a complete Analysis end to end", async () => {
    const { handle, fake } = setup({ processor: createStubProcessor({ delayMs: 0 }) });
    expect((await handle(post())).status).toBe(200);
    expect(fake.analysis("an_123")).toMatchObject({ status: "complete", title: "Stub analysis" });
  });

  it("JobFailure → failAnalysis with the processor's reason, 200, no charge", async () => {
    const { handle, fake } = setup({
      processor: async (job): Promise<JobResult> => buildJobFailure({ analysisId: job.analysisId, reason: "Video is private." }),
    });
    const res = await handle(post());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ outcome: "failed" });
    expect(fake.analysis("an_123")).toMatchObject({ status: "failed", failureReason: "Video is private." });
    expect(fake.credits("u1")).toBe(3);
  });

  it("records the failure code and category alongside the reason", async () => {
    const cases: Array<[JobFailureCode | undefined, string, string]> = [
      ["platform_blocked", "platform_blocked", "blocked"],
      ["video_unavailable", "video_unavailable", "unavailable"],
      ["video_too_large", "video_too_large", "too_large"],
      ["timeout", "timeout", "timeout"],
      ["scrape_failed", "scrape_failed", "unknown"],
      [undefined, "unknown", "unknown"],
    ];
    for (const [code, failureCode, failureCategory] of cases) {
      const { handle, fake } = setup({
        processor: async (job): Promise<JobResult> =>
          buildJobFailure({ analysisId: job.analysisId, reason: "nope", code }),
      });
      await handle(post());
      expect(fake.analysis("an_123")).toMatchObject({ status: "failed", metadata: { failureCode, failureCategory } });
    }
  });

  it("a throwing processor fails the Analysis with a safe reason and still returns 200", async () => {
    const { handle, fake, log } = setup({
      processor: async () => {
        throw new Error("GEMINI_API_KEY=sk-secret-123 exploded at /app/secret/path.ts:42");
      },
    });
    const res = await handle(post());
    expect(res.status).toBe(200);
    expect(fake.analysis("an_123")).toMatchObject({ status: "failed", failureReason: INTERNAL_FAILURE_REASON });
    expect(JSON.stringify(res.body)).not.toContain("sk-secret");
    expect(JSON.stringify(fake.analysis("an_123"))).not.toContain("sk-secret");
    expect(log.error).toHaveBeenCalled();
    expect(fake.credits("u1")).toBe(3);
  });

  it("an invalid processor result fails the Analysis with a safe reason", async () => {
    const { handle, fake } = setup({ processor: (async () => ({ success: true, nonsense: 1 })) as unknown as Processor });
    expect((await handle(post())).status).toBe(200);
    expect(fake.analysis("an_123")).toMatchObject({ status: "failed", failureReason: INVALID_RESULT_REASON });
  });

  it("truncates an overlong processor failure reason", async () => {
    const { handle, fake } = setup({
      processor: async (job) => buildJobFailure({ analysisId: job.analysisId, reason: "x".repeat(5000) }),
    });
    await handle(post());
    expect(fake.analysis("an_123")?.failureReason).toHaveLength(500);
  });

  it("redelivery while processing re-runs the job and completes it", async () => {
    const { handle, fake, processor } = setup({ analyses: [pendingAnalysis({ status: "processing" })] });
    const res = await handle(post());
    expect(res.status).toBe(200);
    expect(processor).toHaveBeenCalledTimes(1);
    expect(fake.analysis("an_123")?.status).toBe("complete");
  });

  it("redelivery after completion is idempotent: processor not re-run, no second charge", async () => {
    const { handle, fake, processor } = setup();
    await handle(post());
    const writesAfterFirst = fake.state.writes;
    const second = await handle(post());
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({ outcome: "already_terminal", status: "complete" });
    expect(processor).toHaveBeenCalledTimes(1);
    expect(fake.state.writes).toBe(writesAfterFirst);
    expect(fake.credits("u1")).toBe(2);
  });

  it("two concurrent deliveries complete once and charge once", async () => {
    const { handle, fake } = setup();
    const [a, b] = await Promise.all([handle(post()), handle(post())]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(fake.analysis("an_123")?.status).toBe("complete");
    expect(fake.credits("u1")).toBe(2);
  });
});

describe("infrastructure errors", () => {
  it("500s (QStash retries) when the DB is down at the start; processor not run", async () => {
    const { handle, fake, processor } = setup();
    fake.state.down = true;
    const res = await handle(post());
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain("ECONNREFUSED");
    expect(processor).not.toHaveBeenCalled();
  });

  it("500s when the DB goes down while persisting the result", async () => {
    const { handle, fake } = setup({
      processor: async (job) => {
        fake.state.down = true;
        return buildJobSuccess({ analysisId: job.analysisId });
      },
    });
    const res = await handle(post());
    expect(res.status).toBe(500);
  });

  it("500s when the processor throws AND the DB is down (so failure gets recorded on retry)", async () => {
    const { handle, fake } = setup({
      processor: async () => {
        fake.state.down = true;
        throw new Error("boom");
      },
    });
    expect((await handle(post())).status).toBe(500);
  });

  it("treats an illegal transition at completion time as a no-op", async () => {
    const { handle, fake } = setup({
      processor: async (job) => {
        const row = fake.analysis(job.analysisId);
        if (row) row.status = "failed"; // raced: another delivery failed it
        return buildJobSuccess({ analysisId: job.analysisId });
      },
    });
    const res = await handle(post());
    expect(res.status).toBe(200);
    expect(fake.analysis("an_123")?.status).toBe("failed");
  });
});
