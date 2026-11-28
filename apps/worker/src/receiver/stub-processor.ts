import type { JobRequest, JobResult } from "@clipalchemy/contract";

/** A processor turns a validated job into a terminal result. Never throws for expected failures. */
export type Processor = (job: JobRequest) => Promise<JobResult>;

export interface StubProcessorOptions {
  /** Simulated work duration, so the UI visibly shows pending → processing → complete. */
  delayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
}

export const STUB_MODEL = "stub";
export const DEFAULT_STUB_DELAY_MS = 4000;

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function stubOutput(job: JobRequest): string {
  return [
    "# Stub analysis",
    "",
    "This is a **hard-coded stub Output** produced by the walking-skeleton worker (Slice 6).",
    "No video was downloaded and no AI model was called.",
    "",
    `- Platform: ${job.platform}`,
    `- Analysis Type: ${job.type}`,
    `- Source: ${job.videoUrl}`,
    "",
    "The real pipeline (scrape → compress → Gemini) replaces this in a later slice.",
  ].join("\n");
}

export function createStubProcessor(options: StubProcessorOptions = {}): Processor {
  const delayMs = options.delayMs ?? DEFAULT_STUB_DELAY_MS;
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? (() => new Date());

  return async (job) => {
    const startedAt = now();
    if (delayMs > 0) await sleep(delayMs);
    const finishedAt = now();
    return {
      success: true,
      analysisId: job.analysisId,
      title: "Stub analysis",
      output: stubOutput(job),
      metadata: {
        cached: false,
        model: STUB_MODEL,
        processedAt: finishedAt.toISOString(),
        durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
      },
    };
  };
}
