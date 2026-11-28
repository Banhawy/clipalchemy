import { describe, it, expect } from "vitest";
import { detectPlatform } from "./platform";

// Exhaustive cases live in packages/contract/src/platform.test.ts.
describe("platform re-export", () => {
  it("re-exports the shared detectPlatform", () => {
    expect(detectPlatform("https://www.tiktok.com/@u/video/1")).toBe("tiktok");
    expect(detectPlatform("https://example.com/x")).toBeNull();
  });
});
