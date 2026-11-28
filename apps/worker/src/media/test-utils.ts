import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach } from "vitest";

/** Per-test temp dir, removed afterwards. Use `ctx.dir`. */
export function useTmpDir(): { readonly dir: string } {
  const ctx = { dir: "" };
  beforeEach(async () => {
    ctx.dir = await mkdtemp(path.join(tmpdir(), "media-test-"));
  });
  afterEach(async () => {
    await rm(ctx.dir, { recursive: true, force: true });
  });
  return ctx;
}

export const listDir = (dir: string) => readdir(dir);

/** A Response whose body is streamed in `chunkSize` pieces (never one big buffer). */
export function streamResponse(
  totalBytes: number,
  init: { status?: number; headers?: Record<string, string>; chunkSize?: number } = {},
): Response {
  const chunkSize = init.chunkSize ?? 1024;
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= totalBytes) return controller.close();
      const n = Math.min(chunkSize, totalBytes - sent);
      sent += n;
      controller.enqueue(new Uint8Array(n).fill(7));
    },
  });
  return new Response(body, { status: init.status ?? 200, headers: init.headers });
}

export const noSleep = async (): Promise<void> => {};

/** Records requested delays instead of waiting. */
export function recordingSleep(): { sleep: (ms: number) => Promise<void>; delays: number[] } {
  const delays: number[] = [];
  return {
    delays,
    sleep: async (ms) => {
      delays.push(ms);
    },
  };
}

type Step = Response | Error | (() => Response | Promise<Response>);

/** fetch that serves queued steps in order (last step repeats) and records calls. */
export function scriptedFetch(steps: Step[]): typeof fetch & { calls: { url: string; init?: RequestInit }[] } {
  const calls: { url: string; init?: RequestInit }[] = [];
  let i = 0;
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    const step = steps[Math.min(i++, steps.length - 1)]!;
    if (step instanceof Error) throw step;
    return typeof step === "function" ? step() : step;
  }) as typeof fetch & { calls: typeof calls };
  fn.calls = calls;
  return fn;
}

export const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
