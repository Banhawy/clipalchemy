import { describe, expect, it } from "vitest";
import { buildJobRequest } from "@clipalchemy/contract";
import { QSTASH_RETRIES, createQStashQueue, workerJobsUrl } from "./qstash-queue";

describe("workerJobsUrl", () => {
  it("appends /jobs and tolerates trailing slashes", () => {
    expect(workerJobsUrl("https://worker.example.com")).toBe("https://worker.example.com/jobs");
    expect(workerJobsUrl("https://worker.example.com/")).toBe("https://worker.example.com/jobs");
  });
});

describe("createQStashQueue", () => {
  it("publishes the JobRequest to `${WORKER_URL}/jobs` with retries: 3", async () => {
    const published: unknown[] = [];
    const queue = createQStashQueue({
      getPublisher: () => ({
        async publishJSON(req) {
          published.push(req);
          return {};
        },
      }),
      getWorkerUrl: () => "https://worker.example.com/",
    });
    const job = buildJobRequest();
    await queue.enqueue(job);
    expect(published).toEqual([{ url: "https://worker.example.com/jobs", body: job, retries: 3 }]);
    expect(QSTASH_RETRIES).toBe(3);
  });

  it("reads env lazily: building the queue never touches the publisher", () => {
    let touched = false;
    createQStashQueue({
      getPublisher: () => {
        touched = true;
        throw new Error("no env");
      },
      getWorkerUrl: () => {
        touched = true;
        throw new Error("no env");
      },
    });
    expect(touched).toBe(false);
  });

  it("propagates publisher errors (so startAnalysis can fail the Analysis)", async () => {
    const queue = createQStashQueue({
      getPublisher: () => ({
        async publishJSON() {
          throw new Error("boom");
        },
      }),
      getWorkerUrl: () => "https://w.example.com",
    });
    await expect(queue.enqueue(buildJobRequest())).rejects.toThrow("boom");
  });
});
