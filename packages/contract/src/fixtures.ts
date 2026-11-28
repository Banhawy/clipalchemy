import type { JobFailure, JobRequest, JobSuccess } from "./job";

/** Small builders shared by tests across web/worker. Overrides win. */
export function buildJobRequest(overrides: Partial<JobRequest> = {}): JobRequest {
  return {
    analysisId: "an_123",
    videoUrl: "https://www.instagram.com/reel/abc123/",
    platform: "instagram",
    type: "cooking",
    ...overrides,
  };
}

export function buildJobSuccess(overrides: Partial<JobSuccess> = {}): JobSuccess {
  return {
    success: true,
    analysisId: "an_123",
    title: "Garlic Butter Pasta",
    output: "# Garlic Butter Pasta\n\n1. Boil pasta.",
    thumbnailUrl: "https://example.com/thumb.jpg",
    videoUrl: "https://example.com/video.mp4",
    ingredients: [{ name: "Pasta", quantity: "200", unit: "g" }],
    metadata: {
      cached: false,
      model: "gemini-2.5-flash-lite",
      mimeType: "video/mp4",
      processedAt: "2026-01-01T00:00:00.000Z",
      durationMs: 42_000,
    },
    ...overrides,
  };
}

export function buildJobFailure(overrides: Partial<JobFailure> = {}): JobFailure {
  return {
    success: false,
    analysisId: "an_123",
    reason: "Unable to access the video. Please check that the URL is public.",
    code: "scrape_failed",
    ...overrides,
  };
}
