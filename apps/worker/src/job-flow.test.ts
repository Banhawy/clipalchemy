import { JobResultSchema, buildJobRequest, type JobRequest } from "@clipalchemy/contract";
import { describe, expect, it } from "vitest";
import { MediaError } from "./media";
import { cookingOutput, fakePrepared, flush, makeDeps } from "./pipeline/test-utils";
import { processJob } from "./pipeline";
import { createJobHandler, type Processor } from "./receiver";
import { createFakeDb, createFakeLogger, pendingAnalysis } from "./receiver/test-utils";

/**
 * End-to-end over the REAL seams: `createJobHandler` (receiver) -> REAL `processJob`
 * (pipeline) -> REAL `markProcessing` / `completeAnalysis` / `failAnalysis` (db).
 * Only the outside world is faked: Gemini, Blob, scrape/download/ffmpeg and the database.
 */
function setup(analysisIds: string[], credits = 3) {
  const fake = createFakeDb({
    analyses: analysisIds.map((id) => pendingAnalysis({ id })),
    users: { u1: { credits } },
  });
  const { deps, calls, cache } = makeDeps();
  // Mirror the composition root: results the real pipeline returned must satisfy the contract.
  const processor: Processor = async (job) => {
    const result = await processJob(job, deps);
    expect(JobResultSchema.safeParse(result).success).toBe(true);
    return result;
  };
  const handle = createJobHandler({
    verify: async () => true,
    db: fake.db,
    processor,
    log: createFakeLogger(),
  });
  const deliver = (job: JobRequest) =>
    handle({
      method: "POST",
      path: "/jobs",
      headers: { "upstash-signature": "sig" },
      rawBody: JSON.stringify(job),
    });
  return { fake, deps, calls, cache, deliver };
}

const job = (analysisId: string, overrides: Partial<JobRequest> = {}) =>
  buildJobRequest({
    analysisId,
    videoUrl: "https://www.instagram.com/reel/abc/",
    platform: "instagram",
    type: "cooking",
    ...overrides,
  });

describe("job handler + real processJob", () => {
  it("completes an Analysis with Output, ingredients and thumbnail URL, and charges one credit", async () => {
    const { fake, deliver } = setup(["a1"]);

    const res = await deliver(job("a1"));

    expect(res).toMatchObject({ status: 200, body: { ok: true, outcome: "completed" } });
    const row = fake.analysis("a1")!;
    expect(row).toMatchObject({
      status: "complete",
      title: cookingOutput.title,
      output: cookingOutput.output,
      ingredients: cookingOutput.ingredients,
      hasThumbnail: true,
      mimeType: "video/mp4",
      creditCharged: true,
    });
    expect(row.thumbnailUrl).toMatch(/^https:\/\/blob\.test\/thumbnails\//);
    expect(row.videoUrl).toMatch(/^https:\/\/blob\.test\/videos\//);
    expect(row.metadata).toMatchObject({ cached: false, model: "gemini-2.5-flash-lite" });
    expect(fake.credits("u1")).toBe(2);
  });

  it("serves a second identical job from the cache and does NOT charge a second credit", async () => {
    const { fake, deps, calls, deliver } = setup(["a1", "a2"]);

    await deliver(job("a1"));
    await flush(); // the cache write is fire-and-forget
    expect(calls.putCache).toBe(1);
    expect(fake.credits("u1")).toBe(2);

    const res = await deliver(job("a2"));

    expect(res).toMatchObject({ status: 200, body: { ok: true, outcome: "completed" } });
    // Second job never touched the media/AI layers.
    expect(deps.prepareVideo).toHaveBeenCalledTimes(1);
    expect(deps.analyzeVideo).toHaveBeenCalledTimes(1);
    const second = fake.analysis("a2")!;
    expect(second).toMatchObject({
      status: "complete",
      title: cookingOutput.title,
      output: cookingOutput.output,
      ingredients: cookingOutput.ingredients,
      creditCharged: false,
    });
    expect(second.thumbnailUrl).toMatch(/^https:\/\/blob\.test\/thumbnails\//);
    expect(second.metadata).toMatchObject({ cached: true });
    expect(fake.credits("u1")).toBe(2); // unchanged: cache hits are free
  });

  it("a cache hit is free even for the very first Analysis (no charge when metadata.cached)", async () => {
    const { fake, deliver, cache } = setup(["a1"]);
    // Pre-seed the cache as if a different user had already analysed this video.
    const warm = setup(["w"]);
    await warm.deliver(job("w"));
    await flush();
    for (const [key, entry] of warm.cache) cache.set(key, entry);

    await deliver(job("a1"));

    expect(fake.analysis("a1")).toMatchObject({ status: "complete", creditCharged: false });
    expect(fake.credits("u1")).toBe(3);
  });

  it("a failing job ends `failed` with the user-facing reason and charges nothing", async () => {
    const { fake, deps, deliver } = setup(["a1"]);
    deps.prepareVideo.mockImplementation(async () => {
      throw new MediaError("scrape_failed", "We couldn't fetch this video.");
    });

    const res = await deliver(job("a1"));

    expect(res).toMatchObject({ status: 200, body: { ok: true, outcome: "failed" } });
    expect(fake.analysis("a1")).toMatchObject({
      status: "failed",
      failureReason: "We couldn't fetch this video.",
    });
    expect(fake.analysis("a1")!.creditCharged).toBe(false);
    expect(fake.credits("u1")).toBe(3);
  });

  it("a Gemini failure (unexpected error) fails the Analysis with a generic reason, no charge", async () => {
    const { fake, deps, deliver } = setup(["a1"]);
    deps.analyzeVideo.mockImplementation(async () => {
      throw new Error("boom https://secret.example/?key=abc");
    });
    const prepared = fakePrepared();
    deps.prepareVideo.mockImplementation(async () => prepared);

    await deliver(job("a1"));

    const row = fake.analysis("a1")!;
    expect(row.status).toBe("failed");
    expect(row.failureReason).not.toContain("secret");
    expect(fake.credits("u1")).toBe(3);
    expect(prepared.cleanup).toHaveBeenCalled();
  });

  it("a `diy` job fails cleanly with unsupported_type and never touches media or AI", async () => {
    const { fake, deps, deliver } = setup(["a1"]);

    const res = await deliver(job("a1", { type: "diy" }));

    expect(res).toMatchObject({ status: 200, body: { ok: true, outcome: "failed" } });
    expect(fake.analysis("a1")).toMatchObject({ status: "failed", creditCharged: false });
    expect(fake.analysis("a1")!.failureReason).toBeTruthy();
    expect(deps.prepareVideo).not.toHaveBeenCalled();
    expect(deps.analyzeVideo).not.toHaveBeenCalled();
    expect(fake.credits("u1")).toBe(3);
  });

  it("`diy` surfaces the unsupported_type code from the pipeline itself", async () => {
    const { deps } = makeDeps();
    expect(await processJob(job("a1", { type: "diy" }), deps)).toMatchObject({
      success: false,
      code: "unsupported_type",
    });
  });
});
