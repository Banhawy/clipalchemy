import { describe, expect, it } from "vitest";
import * as media from "./index";

describe("media public API", () => {
  it("exports the pipeline entry points", () => {
    for (const name of ["prepareVideo", "scrapeVideoUrl", "downloadVideo", "compressVideo", "buildFfmpegArgs", "MediaError"]) {
      expect(typeof (media as Record<string, unknown>)[name]).toBe("function");
    }
  });
});
