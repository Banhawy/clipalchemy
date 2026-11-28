import { describe, expect, it } from "vitest";
import { AnalysisStatus as PrismaAnalysisStatus } from "@prisma/client";
import {
  ANALYSIS_EVENTS,
  ANALYSIS_STATUSES,
  IllegalTransitionError,
  isTerminal,
  transition,
  type AnalysisEvent,
  type AnalysisStatus,
} from "./status";

const LEGAL: Record<string, AnalysisStatus> = {
  "pending:start": "processing",
  "pending:fail": "failed",
  "processing:succeed": "complete",
  "processing:fail": "failed",
};

describe("AnalysisStatus", () => {
  it("matches the generated Prisma enum exactly", () => {
    expect([...ANALYSIS_STATUSES].sort()).toEqual(Object.values(PrismaAnalysisStatus).sort());
    // compile-time: each side is assignable to the other
    const a: AnalysisStatus = "pending" as PrismaAnalysisStatus;
    const b: PrismaAnalysisStatus = "pending" as AnalysisStatus;
    expect([a, b]).toEqual(["pending", "pending"]);
  });
});

describe("transition", () => {
  for (const status of ANALYSIS_STATUSES) {
    for (const event of ANALYSIS_EVENTS) {
      const key = `${status}:${event}`;
      const expected = LEGAL[key];
      if (expected) {
        it(`${status} --${event}--> ${expected}`, () => {
          expect(transition(status, event)).toBe(expected);
        });
      } else {
        it(`${status} --${event}--> throws IllegalTransitionError`, () => {
          let err: unknown;
          try {
            transition(status, event);
          } catch (e) {
            err = e;
          }
          expect(err).toBeInstanceOf(IllegalTransitionError);
          const e = err as IllegalTransitionError;
          expect(e.from).toBe(status);
          expect(e.event).toBe(event satisfies AnalysisEvent);
        });
      }
    }
  }

  it("covers the full 4x3 matrix", () => {
    expect(ANALYSIS_STATUSES.length * ANALYSIS_EVENTS.length).toBe(12);
    expect(Object.keys(LEGAL).length).toBe(4);
  });
});

describe("isTerminal", () => {
  it.each([
    ["pending", false],
    ["processing", false],
    ["complete", true],
    ["failed", true],
  ] as const)("%s -> %s", (status, expected) => {
    expect(isTerminal(status)).toBe(expected);
  });
});
