import { describe, it, expect } from "vitest";
import { healthPayload } from "./health";

describe("worker health", () => {
  it("reports ok with the contract version", () => {
    const payload = healthPayload();
    expect(payload.status).toBe("ok");
    expect(typeof payload.contract).toBe("string");
  });

  it("reports the downloader version when known, so a stale image is visible at a glance", () => {
    expect(healthPayload({ downloaderVersion: "2026.10.26" })).toMatchObject({
      status: "ok",
      downloader: { name: "yt-dlp", version: "2026.10.26" },
    });
  });

  it("omits the downloader entirely when it is unavailable", () => {
    expect(healthPayload({ downloaderVersion: undefined })).not.toHaveProperty("downloader");
    expect(healthPayload()).not.toHaveProperty("downloader");
  });
});
