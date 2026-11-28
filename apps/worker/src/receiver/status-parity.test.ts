import { AnalysisStatusSchema } from "@clipalchemy/contract";
import { AnalysisStatus, ANALYSIS_STATUSES } from "@clipalchemy/db";
import { describe, expect, it } from "vitest";

/**
 * One-source-of-truth guard: `contract` deliberately does not import `db`, so the status
 * vocabulary exists twice (Zod enum in contract, Prisma enum in db). They must never drift,
 * or the worker would write a status the web tier can't parse (or vice versa).
 */
describe("Analysis status parity", () => {
  it("contract AnalysisStatusSchema equals the Prisma AnalysisStatus enum", () => {
    expect([...AnalysisStatusSchema.options].sort()).toEqual(Object.values(AnalysisStatus).sort());
  });

  it("also equals the db state-machine status list", () => {
    expect([...AnalysisStatusSchema.options].sort()).toEqual([...ANALYSIS_STATUSES].sort());
  });
});
