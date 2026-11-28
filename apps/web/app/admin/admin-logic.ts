/**
 * Pure decision logic for the admin surface (no I/O, no Next/Prisma imports), so every rule
 * that matters — query parsing, credit validation, the self-demotion rule, chart scaling,
 * stats rollups — is unit-tested in admin-logic.test.ts.
 */

// ---------------------------------------------------------------------------
// Users: search + pagination
// ---------------------------------------------------------------------------

export const USERS_PAGE_SIZE = 20;
export const MAX_SEARCH_LENGTH = 100;
const MAX_PAGE = 100_000;

export interface UsersQuery {
  /** Trimmed search text ("" = no filter). */
  q: string;
  /** 1-based page number. */
  page: number;
  skip: number;
  take: number;
}

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Parses `?q=&page=` defensively: garbage in => first page, no filter. */
export function parseUsersQuery(
  params: Record<string, string | string[] | undefined>,
  pageSize: number = USERS_PAGE_SIZE,
): UsersQuery {
  const q = (firstValue(params.q) ?? "").trim().slice(0, MAX_SEARCH_LENGTH);
  const raw = firstValue(params.page);
  const parsed = raw !== undefined && /^\d+$/.test(raw) ? Number(raw) : 1;
  const page = Math.min(Math.max(parsed, 1), MAX_PAGE);
  return { q, page, skip: (page - 1) * pageSize, take: pageSize };
}

/** Prisma `where` for the user search: case-insensitive match on email or name. */
export function buildUserSearchWhere(q: string) {
  if (q === "") return undefined;
  return {
    OR: [
      { email: { contains: q, mode: "insensitive" as const } },
      { name: { contains: q, mode: "insensitive" as const } },
    ],
  };
}

export function totalPages(total: number, pageSize: number = USERS_PAGE_SIZE): number {
  return Math.max(1, Math.ceil(total / pageSize));
}

/** Link target for another page of the users table, preserving the search. */
export function usersHref(q: string, page: number): string {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (page > 1) params.set("page", String(page));
  const qs = params.toString();
  return qs ? `/admin/users?${qs}` : "/admin/users";
}

// ---------------------------------------------------------------------------
// Users: mutations
// ---------------------------------------------------------------------------

export const MAX_CREDIT_DELTA = 1_000_000;

export type CreditAdjustment = { ok: true; delta: number } | { ok: false; error: string };

/** Validates the submitted credit delta: a whole number, non-zero, within ±MAX_CREDIT_DELTA. */
export function parseCreditDelta(value: unknown): CreditAdjustment {
  if (typeof value !== "string" || !/^[+-]?\d{1,7}$/.test(value.trim())) {
    return { ok: false, error: "invalid_credits" };
  }
  const delta = Number(value.trim());
  if (delta === 0 || Math.abs(delta) > MAX_CREDIT_DELTA) return { ok: false, error: "invalid_credits" };
  return { ok: true, delta };
}

/** New balance after an adjustment; credits never go below zero. */
export function applyCreditDelta(current: number, delta: number): number {
  return Math.max(0, current + delta);
}

/** An admin may not remove their own admin flag (prevents locking everyone out). */
export function canSetAdminFlag(input: {
  actorId: string;
  targetId: string;
  makeAdmin: boolean;
}): { ok: true } | { ok: false; error: string } {
  if (input.actorId === input.targetId && !input.makeAdmin) {
    return { ok: false, error: "self_demotion" };
  }
  return { ok: true };
}

export const NOTICES: Record<string, { tone: "ok" | "error"; text: string }> = {
  admin_updated: { tone: "ok", text: "Admin access updated." },
  credits_updated: { tone: "ok", text: "Credits updated." },
  self_demotion: { tone: "error", text: "You can't remove your own admin access." },
  invalid_credits: {
    tone: "error",
    text: "Enter a whole number of credits to add or remove (e.g. 5 or -3).",
  },
  not_found: { tone: "error", text: "That user no longer exists." },
  invalid_request: { tone: "error", text: "Invalid request." },
};

/** Only same-section relative targets are allowed as post-action redirects. */
export function safeUsersReturnTo(value: unknown): string {
  if (typeof value !== "string") return "/admin/users";
  if (!/^\/admin\/users(\?[^\\#]*)?$/.test(value) || value.startsWith("//")) return "/admin/users";
  return value;
}

export function withNotice(path: string, code: string): string {
  const url = new URL(path, "http://local");
  url.searchParams.set("notice", code);
  return `${url.pathname}${url.search}`;
}

// ---------------------------------------------------------------------------
// Dashboard: stats rollups + chart scaling
// ---------------------------------------------------------------------------

const MS_PER_DAY = 86_400_000;

export interface StatsRow {
  date: Date;
  totalViews: number;
  userCount: number;
  userDelta: number;
  paidUserCount: number;
  paidUserDelta: number;
  totalRevenue: number;
  prevDayViewsChangePercent: string;
}

export interface SeriesPoint {
  /** `YYYY-MM-DD` */
  date: string;
  views: number;
  signups: number;
  revenue: number;
  /** False for days with no DailyStats row (drawn as an empty slot). */
  hasData: boolean;
}

function utcMidnight(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/**
 * One point per day for the `days` days ending at `endDate` (inclusive), oldest first,
 * filling days without a row with zeros.
 */
export function buildSeries(rows: readonly StatsRow[], endDate: Date, days = 30): SeriesPoint[] {
  const byDay = new Map(rows.map((row) => [utcMidnight(row.date), row]));
  const end = utcMidnight(endDate);
  const points: SeriesPoint[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = end - i * MS_PER_DAY;
    const row = byDay.get(day);
    points.push({
      date: new Date(day).toISOString().slice(0, 10),
      views: row?.totalViews ?? 0,
      signups: row?.userDelta ?? 0,
      revenue: row?.totalRevenue ?? 0,
      hasData: row !== undefined,
    });
  }
  return points;
}

/** Sum of `pick` over the last `days` points of a series. */
export function sumLast(series: readonly SeriesPoint[], days: number, pick: (p: SeriesPoint) => number): number {
  return series.slice(-days).reduce((total, point) => total + pick(point), 0);
}

/** Bar heights as whole percentages of the tallest bar (0 stays 0; non-zero is at least 2%). */
export function scaleBars(values: readonly number[]): number[] {
  const max = Math.max(0, ...values);
  if (max <= 0) return values.map(() => 0);
  return values.map((v) => (v <= 0 ? 0 : Math.max(2, Math.round((v / max) * 100))));
}

/**
 * Stats are stale/missing when there is no row at all, or the newest one is older than
 * yesterday-minus-one (the cron computes yesterday at 00:05 UTC, so 2 days behind = missed runs).
 */
export function statsAreStale(latest: Date | null, now: Date = new Date()): boolean {
  if (!latest) return true;
  return utcMidnight(now) - utcMidnight(latest) > 2 * MS_PER_DAY;
}

export function formatMoney(amount: number, currency = "USD"): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount);
}

export function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** `+3` / `-2` / `0` for delta badges. */
export function formatDelta(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}
