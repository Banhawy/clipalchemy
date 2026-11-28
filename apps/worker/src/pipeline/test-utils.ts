import { vi, type Mock } from "vitest";
import type { JobRequest } from "@clipalchemy/contract";
import type { PreparedVideo } from "../media";
import type { AnalysisOutput } from "./gemini";
import type { ProcessJobDeps } from "./process-job";
import type { BlobStore, CachedAnalysis } from "./storage";

export const silentLogger = { info: () => {}, warn: () => {} };

export const NOW = new Date("2026-01-02T03:04:05.000Z");

export const cookingJob: JobRequest = {
  analysisId: "an_1",
  videoUrl: "https://www.instagram.com/reel/abc/",
  platform: "instagram",
  type: "cooking",
};

export function fakePrepared(overrides: Partial<PreparedVideo> = {}): PreparedVideo & { cleanup: ReturnType<typeof vi.fn> } {
  return {
    filePath: "/tmp/fake.mp4",
    mimeType: "video/mp4",
    sizeBytes: 5 * 1024 * 1024,
    originalSizeBytes: 30 * 1024 * 1024,
    wasCompressed: true,
    platform: "instagram",
    source: "native",
    ...overrides,
    cleanup: vi.fn(async () => {}),
  };
}

export const cookingOutput: AnalysisOutput = {
  title: "Garlic Pasta",
  output: "# Garlic Pasta\n\n1. Boil pasta.",
  ingredients: [
    { name: "pasta", quantity: "200", unit: "g" },
    { name: "garlic", quantity: "3", unit: "cloves" },
  ],
  model: "gemini-2.5-flash-lite",
};

/** In-memory BlobStore that records calls; override pieces per test. */
export function memoryStore(overrides: Partial<BlobStore> = {}) {
  const cache = new Map<string, CachedAnalysis>();
  const calls = { putVideo: 0, putThumbnail: 0, getCache: 0, putCache: 0 };
  const store: BlobStore = {
    async putVideo(sourceUrl) {
      calls.putVideo++;
      return `https://blob.test/videos/${encodeURIComponent(sourceUrl)}.mp4`;
    },
    async putThumbnail(sourceUrl) {
      calls.putThumbnail++;
      return `https://blob.test/thumbnails/${encodeURIComponent(sourceUrl)}.jpg`;
    },
    async getCache(sourceUrl, prompt) {
      calls.getCache++;
      return cache.get(`${sourceUrl}|${prompt}`) ?? null;
    },
    async putCache(sourceUrl, prompt, entry) {
      calls.putCache++;
      cache.set(`${sourceUrl}|${prompt}`, entry);
    },
    ...overrides,
  };
  return { store, cache, calls };
}

export function makeDeps(overrides: Partial<ProcessJobDeps> = {}) {
  const prepared = fakePrepared();
  const { store, cache, calls } = memoryStore();
  const deps = {
    prepareVideo: vi.fn<ProcessJobDeps["prepareVideo"]>(async () => prepared),
    analyzeVideo: vi.fn<ProcessJobDeps["analyzeVideo"]>(async () => cookingOutput),
    extractThumbnail: vi.fn<ProcessJobDeps["extractThumbnail"]>(async () => Buffer.from("jpeg")),
    store,
    now: () => NOW,
    logger: silentLogger,
    ...overrides,
  } as ProcessJobDeps & {
    // Overrides are plain functions in practice; callers only assert on mocks they didn't override.
    prepareVideo: Mock<ProcessJobDeps["prepareVideo"]>;
    analyzeVideo: Mock<ProcessJobDeps["analyzeVideo"]>;
    extractThumbnail: Mock<ProcessJobDeps["extractThumbnail"]>;
  };
  return { deps, prepared, cache, calls };
}

/** Let fire-and-forget promises settle. */
export const flush = () => new Promise<void>((r) => setImmediate(r));
