import { Client } from "@upstash/qstash";
import type { JobRequest } from "@clipalchemy/contract";
import type { JobQueue } from "./start-analysis";

/** QStash retries a failed worker delivery this many times (wire contract with the worker). */
export const QSTASH_RETRIES = 3;

/** `https://worker.example.com/` + `/jobs`: tolerate a trailing slash in `WORKER_URL`. */
export function workerJobsUrl(workerUrl: string): string {
  return `${workerUrl.replace(/\/+$/, "")}/jobs`;
}

export interface QStashPublisher {
  publishJSON(request: { url: string; body: JobRequest; retries: number }): Promise<unknown>;
}

/**
 * Queue backed by QStash. `getPublisher` / `getWorkerUrl` are resolved lazily on each
 * `enqueue`, so importing this module (and `next build`) never needs env vars.
 */
export function createQStashQueue(options: {
  getPublisher: () => QStashPublisher;
  getWorkerUrl: () => string;
}): JobQueue {
  return {
    async enqueue(job) {
      await options.getPublisher().publishJSON({
        url: workerJobsUrl(options.getWorkerUrl()),
        body: job,
        retries: QSTASH_RETRIES,
      });
    },
  };
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/** The real queue: `QSTASH_TOKEN` + `WORKER_URL` are read at enqueue time. */
export function createQueueFromEnv(): JobQueue {
  return createQStashQueue({
    getPublisher: () => new Client({ token: requireEnv("QSTASH_TOKEN") }),
    getWorkerUrl: () => requireEnv("WORKER_URL"),
  });
}
