import { describe, expect, it } from "vitest";
import {
  MAX_BACKOFF_MS,
  MAX_CONSECUTIVE_ERRORS,
  POLL_INTERVAL_MS,
  isFatalPollStatus,
  isTerminalStatus,
  nextPollDelayMs,
} from "./polling";

describe("isTerminalStatus", () => {
  it.each([
    ["pending", false],
    ["processing", false],
    ["complete", true],
    ["failed", true],
    [null, false],
    [undefined, false],
  ] as const)("%s -> %s", (status, expected) => {
    expect(isTerminalStatus(status)).toBe(expected);
  });
});

describe("nextPollDelayMs", () => {
  it("polls at the base interval while non-terminal and healthy", () => {
    for (const status of ["pending", "processing", null] as const) {
      expect(nextPollDelayMs({ status, consecutiveErrors: 0 })).toBe(POLL_INTERVAL_MS);
    }
  });

  it("stops on terminal statuses", () => {
    expect(nextPollDelayMs({ status: "complete", consecutiveErrors: 0 })).toBeNull();
    expect(nextPollDelayMs({ status: "failed", consecutiveErrors: 0 })).toBeNull();
  });

  it("backs off exponentially on errors, capped", () => {
    const delays = [1, 2, 3, 4, 5, 6, 7].map((n) =>
      nextPollDelayMs({ status: "pending", consecutiveErrors: n, lastHttpStatus: 500 }),
    );
    expect(delays).toEqual([4_000, 8_000, 16_000, 30_000, 30_000, 30_000, 30_000]);
    for (const d of delays) expect(d).toBeLessThanOrEqual(MAX_BACKOFF_MS);
  });

  it("backs off on network errors (no HTTP status)", () => {
    expect(nextPollDelayMs({ status: "processing", consecutiveErrors: 1 })).toBe(4_000);
  });

  it("gives up after too many consecutive errors", () => {
    expect(
      nextPollDelayMs({ status: "pending", consecutiveErrors: MAX_CONSECUTIVE_ERRORS, lastHttpStatus: 503 }),
    ).toBeNull();
  });

  it("stops immediately on 401 / 404", () => {
    expect(nextPollDelayMs({ status: "pending", consecutiveErrors: 1, lastHttpStatus: 401 })).toBeNull();
    expect(nextPollDelayMs({ status: null, consecutiveErrors: 1, lastHttpStatus: 404 })).toBeNull();
    expect(isFatalPollStatus(500)).toBe(false);
    expect(isFatalPollStatus(undefined)).toBe(false);
  });

  it("a success resets the schedule (errors back to 0)", () => {
    expect(nextPollDelayMs({ status: "processing", consecutiveErrors: 0, lastHttpStatus: 500 })).toBe(
      POLL_INTERVAL_MS,
    );
  });
});
