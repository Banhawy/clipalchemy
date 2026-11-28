import { describe, expect, it } from "vitest";
import { checkCronAuth, resolveCronDate } from "./cron";

describe("checkCronAuth", () => {
  it("is misconfigured when the secret is unset or blank — never allows the run", () => {
    expect(checkCronAuth(undefined, "Bearer x")).toBe("misconfigured");
    expect(checkCronAuth("", "Bearer ")).toBe("misconfigured");
    expect(checkCronAuth("  ", "Bearer   ")).toBe("misconfigured");
  });
  it("rejects missing, malformed and wrong credentials", () => {
    expect(checkCronAuth("s3cret", null)).toBe("unauthorized");
    expect(checkCronAuth("s3cret", "")).toBe("unauthorized");
    expect(checkCronAuth("s3cret", "s3cret")).toBe("unauthorized");
    expect(checkCronAuth("s3cret", "Basic s3cret")).toBe("unauthorized");
    expect(checkCronAuth("s3cret", "Bearer wrong")).toBe("unauthorized");
    expect(checkCronAuth("s3cret", "Bearer s3cret-and-more")).toBe("unauthorized");
    expect(checkCronAuth("s3cret", "bearer s3cret")).toBe("unauthorized");
  });
  it("accepts the exact bearer secret", () => {
    expect(checkCronAuth("s3cret", "Bearer s3cret")).toBe("ok");
  });
});

describe("resolveCronDate", () => {
  const now = new Date("2026-03-10T00:05:00Z");
  it("defaults to yesterday (UTC)", () => {
    expect(resolveCronDate(null, now)).toEqual({ ok: true, date: new Date("2026-03-09T00:00:00Z") });
  });
  it("accepts a backfill date, including today", () => {
    expect(resolveCronDate("2026-01-31", now)).toEqual({ ok: true, date: new Date("2026-01-31T00:00:00Z") });
    expect(resolveCronDate("2026-03-10", now).ok).toBe(true);
  });
  it("rejects invalid and future dates", () => {
    expect(resolveCronDate("2026-02-30", now).ok).toBe(false);
    expect(resolveCronDate("yesterday", now).ok).toBe(false);
    expect(resolveCronDate("", now).ok).toBe(false);
    expect(resolveCronDate("2026-03-11", now).ok).toBe(false);
  });
});
