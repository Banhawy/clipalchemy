/** Pure helpers for the daily-stats cron route (auth + date selection). */
import { createHash, timingSafeEqual } from "node:crypto";
import { parseUtcDateParam, startOfUtcDay, yesterdayUtc } from "@clipalchemy/db";

export type CronAuthResult = "ok" | "unauthorized" | "misconfigured";

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

/**
 * Checks `Authorization: Bearer <CRON_SECRET>` in constant time (both sides are hashed first
 * so the comparison length never depends on the input). An unset/blank secret is
 * `misconfigured`: the job must never run unauthenticated.
 */
export function checkCronAuth(secret: string | undefined, authorization: string | null): CronAuthResult {
  if (!secret || secret.trim() === "") return "misconfigured";
  if (!authorization) return "unauthorized";
  const match = /^Bearer (.+)$/.exec(authorization);
  if (!match) return "unauthorized";
  return timingSafeEqual(digest(match[1] ?? ""), digest(secret)) ? "ok" : "unauthorized";
}

export type CronDateResult = { ok: true; date: Date } | { ok: false; error: string };

/** Default: yesterday (UTC). `?date=YYYY-MM-DD` backfills; future dates are rejected. */
export function resolveCronDate(dateParam: string | null, now: Date = new Date()): CronDateResult {
  if (dateParam === null) return { ok: true, date: yesterdayUtc(now) };
  const parsed = parseUtcDateParam(dateParam);
  if (!parsed) return { ok: false, error: "Invalid `date`; expected a real calendar date as YYYY-MM-DD." };
  if (parsed.getTime() > startOfUtcDay(now).getTime()) {
    return { ok: false, error: "`date` must not be in the future." };
  }
  return { ok: true, date: parsed };
}
