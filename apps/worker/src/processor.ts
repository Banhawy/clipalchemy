import type { WorkerConfig } from "./config";
import { createProcessJobDeps, processJob, type Env, type Logger as PipelineLogger } from "./pipeline";
import { createStubProcessor, type Processor } from "./receiver";

/**
 * Pick the job processor for this process: the real pipeline by default, the canned
 * stub only when explicitly requested (`PROCESSOR=stub`, see config.ts).
 *
 * The real deps are built ONCE (clients/tokens bound at startup); `processJob` never
 * throws, so the receiver's `markProcessing → process → complete/fail` flow always gets
 * a schema-valid `JobResult`. Charging is decided later by `completeAnalysis` from
 * `result.metadata.cached` (see receiver/handler.ts `toCompleteInput`).
 */
export function createProcessor(config: Pick<WorkerConfig, "processor">, env: Env, logger: PipelineLogger): Processor {
  if (config.processor === "stub") return createStubProcessor();
  const deps = { ...createProcessJobDeps(env, logger), logger };
  return (job) => processJob(job, deps);
}
