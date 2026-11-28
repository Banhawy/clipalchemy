import { z } from "zod";

/**
 * Analysis lifecycle: pending (queued) → processing (worker running) →
 * complete (Output ready) | failed. Mirrors the Prisma `AnalysisStatus` enum in
 * `packages/db` (same four values) — kept independent so `contract` never
 * imports from `db`.
 */
export const AnalysisStatusSchema = z.enum([
  "pending",
  "processing",
  "complete",
  "failed",
]);
export type AnalysisStatus = z.infer<typeof AnalysisStatusSchema>;

/**
 * The technical `type` value sent to the Video Processor. Built-in Categories
 * map 1:1; every Custom Category collapses to `custom`.
 */
export const AnalysisTypeSchema = z.enum([
  "cooking",
  "face-masks",
  "diy",
  "custom",
]);
export type AnalysisType = z.infer<typeof AnalysisTypeSchema>;

/** Source platforms the Video Processor can scrape. */
export const PlatformSchema = z.enum([
  "instagram",
  "facebook",
  "youtube",
  "tiktok",
]);
export type Platform = z.infer<typeof PlatformSchema>;
