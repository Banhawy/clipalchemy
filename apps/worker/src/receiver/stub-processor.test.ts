import { JobResultSchema, buildJobRequest } from "@clipalchemy/contract";
import { describe, expect, it, vi } from "vitest";
import { createStubProcessor } from "./stub-processor";

describe("createStubProcessor", () => {
  it("returns a JobSuccess that validates against JobResultSchema", async () => {
    const processor = createStubProcessor({ delayMs: 0 });
    const result = await processor(buildJobRequest({ analysisId: "an_9" }));
    const parsed = JobResultSchema.safeParse(result);
    expect(parsed.success).toBe(true);
    expect(result).toMatchObject({
      success: true,
      analysisId: "an_9",
      title: "Stub analysis",
      metadata: { cached: false },
    });
    if (result.success) expect(result.output).toContain("Stub analysis");
  });

  it("waits for the injected delay", async () => {
    const sleep = vi.fn(async () => undefined);
    const processor = createStubProcessor({ delayMs: 1234, sleep });
    await processor(buildJobRequest());
    expect(sleep).toHaveBeenCalledWith(1234);
  });

  it("skips sleeping when the delay is 0", async () => {
    const sleep = vi.fn(async () => undefined);
    await createStubProcessor({ delayMs: 0, sleep })(buildJobRequest());
    expect(sleep).not.toHaveBeenCalled();
  });
});
