import { buildJobRequest } from "@clipalchemy/contract";
import { describe, expect, it, vi } from "vitest";
import { createProcessor } from "./processor";
import { STUB_MODEL } from "./receiver";

const silent = { info: () => {}, warn: () => {} };

describe("createProcessor", () => {
  it("PROCESSOR=stub returns the canned stub, with no pipeline env needed", async () => {
    vi.useFakeTimers();
    try {
      const processor = createProcessor({ processor: "stub" }, {}, silent);
      const pending = processor(buildJobRequest());
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await pending).toMatchObject({ success: true, title: "Stub analysis", metadata: { model: STUB_MODEL } });
    } finally {
      vi.useRealTimers();
    }
  });

  it("the real processor fails fast, naming every missing variable, when env is incomplete", () => {
    expect(() => createProcessor({ processor: "real" }, {}, silent)).toThrow(
      /GEMINI_API_KEY, BLOB_READ_WRITE_TOKEN/,
    );
  });

  it("the real processor builds from a complete env without making any network call", () => {
    const processor = createProcessor(
      { processor: "real" },
      { GEMINI_API_KEY: "g", BLOB_READ_WRITE_TOKEN: "b", APIHUT_API_KEY: "a" },
      silent,
    );
    expect(typeof processor).toBe("function");
  });
});
