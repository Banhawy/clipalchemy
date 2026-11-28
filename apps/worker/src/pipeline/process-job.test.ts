import { describe, expect, it, vi } from "vitest";
import { JobResultSchema, resolveAnalysisConfig, type JobFailure, type JobRequest, type JobSuccess } from "@clipalchemy/contract";
import { planYoutubeDirect } from "../lib";
import { MediaError } from "../media";
import { PipelineError } from "./errors";
import { processJob } from "./process-job";
import { cookingJob, cookingOutput, fakePrepared, flush, makeDeps, memoryStore, NOW } from "./test-utils";

/** Result must always satisfy the shared contract. */
async function run(job: JobRequest, deps: Parameters<typeof processJob>[1]) {
  const result = await processJob(job, deps);
  expect(JobResultSchema.safeParse(result).success).toBe(true);
  return result;
}
const asSuccess = (r: Awaited<ReturnType<typeof run>>): JobSuccess => {
  if (!r.success) throw new Error(`expected success, got ${r.code}: ${r.reason}`);
  return r;
};
const asFailure = (r: Awaited<ReturnType<typeof run>>): JobFailure => {
  if (r.success) throw new Error("expected failure");
  return r;
};

describe("processJob — happy paths", () => {
  it("cooking: returns a valid JobSuccess with ingredients, media URLs and metadata", async () => {
    const { deps, prepared } = makeDeps();
    const result = asSuccess(await run(cookingJob, deps));

    expect(result).toMatchObject({
      analysisId: "an_1",
      title: "Garlic Pasta",
      output: cookingOutput.output,
      ingredients: cookingOutput.ingredients,
    });
    expect(result.videoUrl).toMatch(/^https:\/\/blob\.test\/videos\//);
    expect(result.thumbnailUrl).toMatch(/^https:\/\/blob\.test\/thumbnails\//);
    expect(result.metadata).toMatchObject({
      cached: false,
      model: "gemini-2.5-flash-lite",
      mimeType: "video/mp4",
      processedAt: NOW.toISOString(),
      durationMs: 0,
      compression: { wasCompressed: true, originalSizeMb: 30, finalSizeMb: 5 },
    });
    expect(result.metadata.compression!.compressionRatio).toBeCloseTo(5 / 30);
    expect(prepared.cleanup).toHaveBeenCalledTimes(1);
  });

  it("face-masks: passes the face-masks config to the model and returns ingredients", async () => {
    const { deps } = makeDeps({
      analyzeVideo: vi.fn(async () => ({ ...cookingOutput, title: "Honey Mask" })),
    });
    const result = asSuccess(await run({ ...cookingJob, type: "face-masks" }, deps));
    const expected = resolveAnalysisConfig("face-masks");
    expect(deps.analyzeVideo).toHaveBeenCalledWith(expect.objectContaining({ config: expected }));
    expect(result.title).toBe("Honey Mask");
    expect(result.ingredients).toHaveLength(2);
  });

  it("custom: uses the prompt template and surfaces transcripts", async () => {
    const { deps } = makeDeps({
      analyzeVideo: vi.fn(async () => ({
        title: "Talk",
        output: "notes",
        transcriptEnglish: "hello",
        transcriptOtherLanguage: "hola",
        model: "m",
      })),
    });
    const job: JobRequest = { ...cookingJob, type: "custom", promptTemplate: { prompt: "List the tools used" } };
    const result = asSuccess(await run(job, deps));
    expect(deps.analyzeVideo).toHaveBeenCalledWith(
      expect.objectContaining({ config: expect.objectContaining({ prompt: "List the tools used" }) }),
    );
    expect(result).toMatchObject({ transcriptEnglish: "hello", transcriptOtherLanguage: "hola" });
    expect(result.ingredients).toBeUndefined();
  });

  it("writes the cache (with ingredients/transcripts and media URLs) keyed by url + resolved prompt", async () => {
    const { deps, cache } = makeDeps();
    const result = asSuccess(await run(cookingJob, deps));
    await flush();
    const prompt = resolveAnalysisConfig("cooking");
    if (!prompt.supported) throw new Error();
    const entry = cache.get(`${cookingJob.videoUrl}|${prompt.prompt}`);
    expect(entry).toMatchObject({
      title: result.title,
      output: result.output,
      ingredients: cookingOutput.ingredients,
      videoUrl: result.videoUrl,
      thumbnailUrl: result.thumbnailUrl,
      model: "gemini-2.5-flash-lite",
      cachedAt: NOW.toISOString(),
    });
  });
});

describe("processJob — cache", () => {
  it("a cache hit short-circuits all media/AI work and preserves ingredients + transcripts", async () => {
    const first = makeDeps();
    const customJob: JobRequest = { ...cookingJob, type: "custom", promptTemplate: { prompt: "p" } };
    first.deps.analyzeVideo.mockResolvedValue({
      title: "T",
      output: "O",
      ingredients: [{ name: "x", quantity: "1", unit: "u" }],
      transcriptEnglish: "en",
      transcriptOtherLanguage: "fr",
      model: "m1",
    });
    const original = asSuccess(await run(customJob, first.deps));
    await flush();

    // Second run: shares the cache, but prepare/analyze must not be touched.
    const later = new Date("2026-02-01T00:00:00.000Z");
    const second = makeDeps({ store: first.deps.store, now: () => later });
    const hit = asSuccess(await run({ ...customJob, analysisId: "an_2" }, second.deps));

    expect(second.deps.prepareVideo).not.toHaveBeenCalled();
    expect(second.deps.analyzeVideo).not.toHaveBeenCalled();
    expect(second.deps.extractThumbnail).not.toHaveBeenCalled();
    expect(hit.analysisId).toBe("an_2");
    expect(hit.metadata).toMatchObject({
      cached: true,
      model: "m1",
      cachedAt: NOW.toISOString(),
      processedAt: later.toISOString(),
    });
    expect(hit).toMatchObject({
      title: original.title,
      output: original.output,
      ingredients: [{ name: "x", quantity: "1", unit: "u" }],
      transcriptEnglish: "en",
      transcriptOtherLanguage: "fr",
      videoUrl: original.videoUrl,
      thumbnailUrl: original.thumbnailUrl,
    });
  });

  it("the same video under a different prompt is a miss", async () => {
    const first = makeDeps();
    const a: JobRequest = { ...cookingJob, type: "custom", promptTemplate: { prompt: "A" } };
    await run(a, first.deps);
    await flush();
    const second = makeDeps({ store: first.deps.store });
    await run({ ...a, promptTemplate: { prompt: "B" } }, second.deps);
    expect(second.deps.analyzeVideo).toHaveBeenCalledTimes(1);
  });

  it("a cache write failure (async rejection) does not fail the job", async () => {
    const { store } = memoryStore({
      putCache: async () => {
        throw new Error("blob down");
      },
    });
    const { deps } = makeDeps({ store });
    const result = asSuccess(await run(cookingJob, deps));
    await flush();
    expect(result.title).toBe("Garlic Pasta");
  });

  it("a cache write that throws synchronously does not fail the job", async () => {
    const { store } = memoryStore({
      putCache: (() => {
        throw new Error("sync boom");
      }) as never,
    });
    const { deps } = makeDeps({ store });
    asSuccess(await run(cookingJob, deps));
    await flush();
  });

  it("does not wait for a slow cache write", async () => {
    let release!: () => void;
    const { store } = memoryStore({ putCache: () => new Promise<void>((r) => (release = r)) });
    const { deps } = makeDeps({ store });
    asSuccess(await run(cookingJob, deps)); // resolves while putCache is still pending
    release();
  });

  it("a cache read failure is treated as a miss", async () => {
    const { store } = memoryStore({
      getCache: async () => {
        throw new Error("blob down");
      },
    });
    const { deps } = makeDeps({ store });
    asSuccess(await run(cookingJob, deps));
    expect(deps.analyzeVideo).toHaveBeenCalledTimes(1);
  });

  it("skips the cache write when an upload failed, so a transient failure isn't pinned", async () => {
    const { store, calls } = memoryStore({
      putVideo: async () => {
        throw new Error("blob 500");
      },
    });
    const { deps } = makeDeps({ store });
    const result = asSuccess(await run(cookingJob, deps));
    await flush();
    expect(result.videoUrl).toBeUndefined();
    expect(calls.putCache).toBe(0);
  });
});

describe("processJob — non-fatal media steps", () => {
  it("thumbnail extraction returning null: job succeeds without thumbnailUrl (and is still cached)", async () => {
    const { deps, calls } = makeDeps({ extractThumbnail: vi.fn(async () => null) });
    const result = asSuccess(await run(cookingJob, deps));
    await flush();
    expect(result.thumbnailUrl).toBeUndefined();
    expect(result.videoUrl).toBeDefined();
    expect(calls.putThumbnail).toBe(0);
    expect(calls.putCache).toBe(1);
  });

  it("thumbnail extraction throwing is also non-fatal", async () => {
    const { deps } = makeDeps({
      extractThumbnail: vi.fn(async () => {
        throw new Error("ffmpeg missing");
      }),
    });
    const result = asSuccess(await run(cookingJob, deps));
    expect(result.thumbnailUrl).toBeUndefined();
  });

  it("thumbnail upload failure is non-fatal", async () => {
    const { store } = memoryStore({
      putThumbnail: async () => {
        throw new Error("blob 500");
      },
    });
    const { deps } = makeDeps({ store });
    const result = asSuccess(await run(cookingJob, deps));
    expect(result.thumbnailUrl).toBeUndefined();
    expect(result.videoUrl).toBeDefined();
  });

  it("video upload failure is non-fatal: the Output is still returned, without videoUrl", async () => {
    const { store } = memoryStore({
      putVideo: async () => {
        throw new Error("blob 500");
      },
    });
    const { deps, prepared } = makeDeps({ store });
    const result = asSuccess(await run(cookingJob, deps));
    expect(result.videoUrl).toBeUndefined();
    expect(result.thumbnailUrl).toBeDefined();
    expect(prepared.cleanup).toHaveBeenCalledTimes(1);
  });
});

describe("processJob — failures", () => {
  it("diy → unsupported_type with the config's reason, before any I/O", async () => {
    const { deps } = makeDeps();
    const result = asFailure(await run({ ...cookingJob, type: "diy" }, deps));
    expect(result.code).toBe("unsupported_type");
    expect(result.reason).toContain("diy");
    expect(deps.prepareVideo).not.toHaveBeenCalled();
  });

  it.each([
    ["unsupported_platform"],
    ["scrape_failed"],
    ["download_failed"],
    ["video_too_large"],
    ["compression_failed"],
  ] as const)("MediaError(%s) → JobFailure with that code", async (code) => {
    const { deps } = makeDeps({
      prepareVideo: vi.fn(async () => {
        throw new MediaError(code, "safe message");
      }),
    });
    const result = asFailure(await run(cookingJob, deps));
    expect(result).toMatchObject({ analysisId: "an_1", code, reason: "safe message" });
    expect(deps.analyzeVideo).not.toHaveBeenCalled();
  });

  it.each([["model_error"], ["timeout"], ["invalid_model_response"]] as const)(
    "PipelineError(%s) from the model → JobFailure with that code, and cleanup still runs",
    async (code) => {
      const { deps, prepared } = makeDeps({
        analyzeVideo: vi.fn(async () => {
          throw new PipelineError(code, "safe model message");
        }),
      });
      const result = asFailure(await run(cookingJob, deps));
      expect(result).toMatchObject({ code, reason: "safe model message" });
      expect(prepared.cleanup).toHaveBeenCalledTimes(1);
      expect(deps.extractThumbnail).not.toHaveBeenCalled();
    },
  );

  it("invalid model JSON (via the real parser contract) maps to invalid_model_response", async () => {
    const { analyzeVideo } = await import("./gemini");
    const { deps, prepared } = makeDeps({
      analyzeVideo: (input) =>
        analyzeVideo(
          { ...input, apiKey: "k" },
          {
            createClient: () => ({ models: { generateContent: async () => ({ text: "not json at all" }) } }),
            readFile: async () => Buffer.from("v"),
          },
        ),
    });
    const result = asFailure(await run(cookingJob, deps));
    expect(result.code).toBe("invalid_model_response");
    expect(prepared.cleanup).toHaveBeenCalledTimes(1);
  });

  it("unknown errors → code unknown with a safe message (no stack, no secret)", async () => {
    const { deps, prepared } = makeDeps({
      analyzeVideo: vi.fn(async () => {
        throw new Error("401 key=AIzaSECRET at https://internal/host");
      }),
    });
    const result = asFailure(await run(cookingJob, deps));
    expect(result.code).toBe("unknown");
    expect(result.reason).not.toMatch(/AIza|SECRET|internal|\bat\b.*:\d+/);
    expect(prepared.cleanup).toHaveBeenCalledTimes(1);
  });

  it("a non-Error throw is still a valid unknown failure", async () => {
    const { deps } = makeDeps({
      prepareVideo: vi.fn(async () => {
        throw "string thrown";
      }),
    });
    expect(asFailure(await run(cookingJob, deps)).code).toBe("unknown");
  });

  it("cleanup runs even when it throws, and never masks a success", async () => {
    const prepared = fakePrepared();
    prepared.cleanup.mockRejectedValue(new Error("rm failed"));
    const { deps } = makeDeps({ prepareVideo: vi.fn(async () => prepared) });
    asSuccess(await run(cookingJob, deps));
    expect(prepared.cleanup).toHaveBeenCalledTimes(1);
  });

  it("cleanup is never called when prepareVideo itself failed (it cleans up after itself)", async () => {
    const { deps, prepared } = makeDeps({
      prepareVideo: vi.fn(async () => {
        throw new MediaError("download_failed", "x");
      }),
    });
    await run(cookingJob, deps);
    expect(prepared.cleanup).not.toHaveBeenCalled();
  });
});

describe("processJob — acquisition provenance", () => {
  it("records the acquiring source and downloader version in metadata", async () => {
    const prepared = fakePrepared({ source: "native", downloaderVersion: "2026.10.26" });
    const { deps } = makeDeps({ prepareVideo: vi.fn(async () => prepared) });
    const result = asSuccess(await run(cookingJob, deps));
    expect(result.metadata).toMatchObject({ source: "native", downloaderVersion: "2026.10.26" });
  });

  it("records apihut without a downloader version", async () => {
    const prepared = fakePrepared({ source: "apihut" });
    const { deps } = makeDeps({ prepareVideo: vi.fn(async () => prepared) });
    const result = asSuccess(await run(cookingJob, deps));
    expect(result.metadata.source).toBe("apihut");
    expect(result.metadata.downloaderVersion).toBeUndefined();
  });

  it("surfaces the new failure codes unchanged (platform_blocked, video_unavailable)", async () => {
    for (const code of ["platform_blocked", "video_unavailable"] as const) {
      const { deps } = makeDeps({
        prepareVideo: vi.fn(async () => {
          throw new MediaError(code, `reason for ${code}`);
        }),
      });
      const failure = asFailure(await run(cookingJob, deps));
      expect(failure).toMatchObject({ code, reason: `reason for ${code}` });
    }
  });
});

describe("processJob — YouTube-direct", () => {
  const ytJob: JobRequest = {
    analysisId: "an_yt",
    videoUrl: "https://youtu.be/dQw4w9WgXcQ?si=track",
    platform: "youtube",
    type: "cooking",
  };
  const planDirect = (url: string) => planYoutubeDirect(url, { platform: "youtube", enabled: true });

  it("sends the canonical URL to Gemini and skips download, compression and video upload", async () => {
    const analyzeUrl = vi.fn(async () => cookingOutput);
    const { deps, calls } = makeDeps({ planDirect, analyzeUrl });
    const result = asSuccess(await run(ytJob, deps));

    expect(analyzeUrl).toHaveBeenCalledWith({
      url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      config: expect.objectContaining({ prompt: expect.any(String) }),
    });
    expect(deps.prepareVideo).not.toHaveBeenCalled();
    expect(deps.analyzeVideo).not.toHaveBeenCalled();
    expect(deps.extractThumbnail).not.toHaveBeenCalled();
    expect(calls.putVideo).toBe(0);
    expect(result).toMatchObject({
      title: "Garlic Pasta",
      thumbnailUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
    });
    expect(result.videoUrl).toBeUndefined();
    expect(result.metadata).toMatchObject({ cached: false, source: "gemini-direct" });
    expect(result.metadata.compression).toBeUndefined();
  });

  it("writes the analysis cache so the next request is a hit", async () => {
    const { deps, calls } = makeDeps({ planDirect, analyzeUrl: vi.fn(async () => cookingOutput) });
    asSuccess(await run(ytJob, deps));
    await flush();
    expect(calls.putCache).toBe(1);
    const second = asSuccess(await run(ytJob, deps));
    expect(second.metadata.cached).toBe(true);
  });

  it("falls back to the normal download chain when Gemini rejects the URL", async () => {
    const analyzeUrl = vi.fn(async () => {
      throw new PipelineError("model_error", "rejected");
    });
    const prepared = fakePrepared({ source: "native" });
    const { deps } = makeDeps({ planDirect, analyzeUrl, prepareVideo: vi.fn(async () => prepared) });
    const result = asSuccess(await run(ytJob, deps));

    expect(analyzeUrl).toHaveBeenCalledTimes(1);
    expect(deps.prepareVideo).toHaveBeenCalledTimes(1);
    expect(deps.analyzeVideo).toHaveBeenCalledTimes(1);
    expect(result.metadata.source).toBe("native");
    expect(result.videoUrl).toBeDefined();
    expect(prepared.cleanup).toHaveBeenCalledTimes(1);
  });

  it("falls back on an invalid model response and on an unexpected error too", async () => {
    for (const err of [new PipelineError("invalid_model_response", "bad"), new Error("boom")]) {
      const { deps } = makeDeps({
        planDirect,
        analyzeUrl: vi.fn(async () => {
          throw err;
        }),
      });
      asSuccess(await run(ytJob, deps));
      expect(deps.prepareVideo).toHaveBeenCalledTimes(1);
    }
  });

  it("does not fall back after a timeout: the job fails with timeout", async () => {
    const { deps } = makeDeps({
      planDirect,
      analyzeUrl: vi.fn(async () => {
        throw new PipelineError("timeout", "too slow");
      }),
    });
    const failure = asFailure(await run(ytJob, deps));
    expect(failure.code).toBe("timeout");
    expect(deps.prepareVideo).not.toHaveBeenCalled();
  });

  it("uses the normal path when there is no plan (other platforms, disabled, or no planner)", async () => {
    const analyzeUrl = vi.fn(async () => cookingOutput);
    // No plan for an Instagram URL.
    const a = makeDeps({ planDirect, analyzeUrl });
    asSuccess(await run(cookingJob, a.deps));
    // Planner returns null (feature off).
    const b = makeDeps({ planDirect: () => null, analyzeUrl });
    asSuccess(await run(ytJob, b.deps));
    // Planner absent entirely.
    const c = makeDeps({});
    asSuccess(await run(ytJob, c.deps));

    expect(analyzeUrl).not.toHaveBeenCalled();
    for (const d of [a, b, c]) expect(d.deps.prepareVideo).toHaveBeenCalledTimes(1);
  });

  it("serves a cache hit without planning or calling Gemini at all", async () => {
    const analyzeUrl = vi.fn(async () => cookingOutput);
    const first = makeDeps({ planDirect, analyzeUrl });
    asSuccess(await run(ytJob, first.deps));
    await flush();
    const planSpy = vi.fn(planDirect);
    const second = makeDeps({ planDirect: planSpy, analyzeUrl, store: first.deps.store });
    const hit = asSuccess(await run(ytJob, second.deps));
    expect(hit.metadata.cached).toBe(true);
    expect(planSpy).not.toHaveBeenCalled();
    expect(analyzeUrl).toHaveBeenCalledTimes(1);
  });
});
