import { describe, it, expect } from "vitest";
import { CONTRACT_VERSION, PingSchema } from "./index";

describe("contract", () => {
  it("exposes a version", () => {
    expect(CONTRACT_VERSION).toBe("0.0.0");
  });

  it("validates a ping", () => {
    expect(PingSchema.parse({ ok: true })).toEqual({ ok: true });
  });
});
