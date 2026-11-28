/**
 * Daily stats aggregation (Slice 14, #42). Replaces the old PgBoss `calculateDailyStats` job.
 *
 * `computeDailyStats` is the only entry point. It takes an injectable DB client (the real
 * `PrismaClient` satisfies it structurally — asserted at compile time in daily-stats.test.ts)
 * and injectable metric providers, so it is testable without Stripe, Plausible or a database.
 *
 * Column semantics (the schema is unchanged from the Wasp app, but the meaning is now per-day):
 * - `userCount`     total users registered as of the END of `date` (UTC).
 * - `userDelta`     new signups during `date`.
 * - `paidUserCount` users whose subscription is CURRENTLY active (`isSubscribed`). Subscription
 *                   history is not stored, so a backfilled day reports today's paying users.
 * - `paidUserDelta` change in `paidUserCount` versus the previous day's row (or the full count
 *                   when there is no previous row).
 * - `totalViews`    page views during `date`; `prevDayViewsChangePercent` vs the previous row.
 * - `totalRevenue`  revenue collected during `date`, in whole currency units (dollars).
 *
 * Failure model: a provider that is missing, throws, or returns garbage never fails the job.
 * That metric degrades to zero in the result, a warning is recorded, and — importantly — the
 * stored value from an earlier successful run is NOT overwritten with the zero.
 */
import { SUBSCRIBED_STATUSES } from "./subscription";

// ---------------------------------------------------------------------------
// Pure date helpers (all UTC)
// ---------------------------------------------------------------------------

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Midnight UTC of the day containing `date`. */
export function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

export function addUtcDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * MS_PER_DAY);
}

/** The UTC day before the one containing `now` — the day the cron computes by default. */
export function yesterdayUtc(now: Date = new Date()): Date {
  return addUtcDays(startOfUtcDay(now), -1);
}

/** `YYYY-MM-DD` (UTC). */
export function formatUtcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

const DATE_PARAM_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Strictly parses a `YYYY-MM-DD` string into midnight UTC. Returns null for anything else,
 * including impossible calendar dates such as `2026-02-30`.
 */
export function parseUtcDateParam(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const match = DATE_PARAM_RE.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

// ---------------------------------------------------------------------------
// Providers
// ---------------------------------------------------------------------------

export interface SourceVisitors {
  /** Referrer / traffic source name (e.g. "Google", "Direct / None"). */
  name: string;
  visitors: number;
}

/**
 * Injectable metric sources. Each receives the UTC midnight of the day being computed.
 * A member may be omitted when the provider is not configured; that is reported as a
 * warning, not an error.
 */
export interface DailyStatsProviders {
  /** Revenue collected on `date`, in the smallest currency unit (cents). */
  getRevenueCents?(date: Date): Promise<number>;
  getPageViews?(date: Date): Promise<number>;
  getSources?(date: Date): Promise<SourceVisitors[]>;
}

// ---------------------------------------------------------------------------
// Injectable DB
// ---------------------------------------------------------------------------

export interface DailyStatsUserWhere {
  createdAt?: { gte?: Date; lt?: Date };
  subscriptionStatus?: { in: string[] };
}

export interface DailyStatsData {
  totalViews: number;
  prevDayViewsChangePercent: string;
  userCount: number;
  paidUserCount: number;
  userDelta: number;
  paidUserDelta: number;
  totalRevenue: number;
}

export interface PreviousDailyStats {
  totalViews: number;
  paidUserCount: number;
}

/** Minimal client: the real `PrismaClient` satisfies this (checked at compile time in tests). */
export interface DailyStatsDb {
  user: {
    count(args: { where: DailyStatsUserWhere }): Promise<number>;
  };
  dailyStats: {
    findUnique(args: {
      where: { date: Date };
      select: { totalViews: true; paidUserCount: true };
    }): Promise<PreviousDailyStats | null>;
    upsert(args: {
      where: { date: Date };
      create: DailyStatsData & { date: Date };
      update: Partial<DailyStatsData>;
      select: { id: true };
    }): Promise<{ id: number }>;
  };
  pageViewSource: {
    upsert(args: {
      where: { date_name: { date: Date; name: string } };
      create: { date: Date; name: string; visitors: number; dailyStatsId: number };
      update: { visitors: number; dailyStatsId: number };
    }): Promise<unknown>;
  };
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

export const MAX_STORED_SOURCES = 50;

/** Non-negative finite integer, or null when `value` cannot be trusted as a count. */
function toCount(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return null;
  return Math.round(n);
}

/**
 * Cleans provider output: drops blank names and untrustworthy counts, merges duplicate
 * names (summing visitors), sorts by visitors descending and caps the list.
 */
export function normalizeSources(sources: readonly SourceVisitors[]): SourceVisitors[] {
  const merged = new Map<string, number>();
  for (const source of sources) {
    const name = typeof source?.name === "string" ? source.name.trim().slice(0, 200) : "";
    const visitors = toCount(source?.visitors);
    if (name === "" || visitors === null) continue;
    merged.set(name, (merged.get(name) ?? 0) + visitors);
  }
  return [...merged.entries()]
    .map(([name, visitors]) => ({ name, visitors }))
    .sort((a, b) => b.visitors - a.visitors || a.name.localeCompare(b.name))
    .slice(0, MAX_STORED_SOURCES);
}

/** Day-over-day change as a whole-number percent string; "0" when either side is zero. */
export function viewsChangePercent(current: number, previous: number | null): string {
  if (previous === null || previous <= 0 || current <= 0) return "0";
  return (((current - previous) / previous) * 100).toFixed(0);
}

function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/\s+/g, " ").trim().slice(0, 200) || "unknown error";
}

type ProviderOutcome<T> = { ok: true; value: T } | { ok: false; warning: string };

async function runProvider<T>(
  label: string,
  provider: ((date: Date) => Promise<T>) | undefined,
  date: Date,
): Promise<ProviderOutcome<T>> {
  if (!provider) return { ok: false, warning: `${label}: provider not configured` };
  try {
    return { ok: true, value: await provider(date) };
  } catch (error) {
    return { ok: false, warning: `${label}: ${describeError(error)}` };
  }
}

// ---------------------------------------------------------------------------
// computeDailyStats
// ---------------------------------------------------------------------------

export interface ComputeDailyStatsInput {
  db: DailyStatsDb;
  /** Any instant within the UTC day to compute; normalised to midnight UTC. */
  date: Date;
  providers: DailyStatsProviders;
}

export interface ComputeDailyStatsResult {
  /** `YYYY-MM-DD` (UTC) of the day that was computed. */
  date: string;
  userCount: number;
  signups: number;
  paidUserCount: number;
  /** Zero when the matching provider failed or is unconfigured — see `warnings`. */
  revenueCents: number;
  totalViews: number;
  sourcesStored: number;
  /** One entry per degraded metric. Empty when everything was computed. */
  warnings: string[];
}

export async function computeDailyStats({
  db,
  date,
  providers,
}: ComputeDailyStatsInput): Promise<ComputeDailyStatsResult> {
  const dayStart = startOfUtcDay(date);
  const dayEnd = addUtcDays(dayStart, 1);
  const prevDay = addUtcDays(dayStart, -1);

  // DB reads. These are the job's own responsibility: if they fail, the error propagates.
  const [userCount, signups, paidUserCount, previous] = await Promise.all([
    db.user.count({ where: { createdAt: { lt: dayEnd } } }),
    db.user.count({ where: { createdAt: { gte: dayStart, lt: dayEnd } } }),
    // Same statuses as `isSubscribed` (asserted in tests); a count avoids loading every user.
    db.user.count({ where: { subscriptionStatus: { in: [...SUBSCRIBED_STATUSES] } } }),
    db.dailyStats.findUnique({
      where: { date: prevDay },
      select: { totalViews: true, paidUserCount: true },
    }),
  ]);

  // Providers run in parallel and never throw.
  const [revenue, views, sources] = await Promise.all([
    runProvider("revenue", providers.getRevenueCents?.bind(providers), dayStart),
    runProvider("pageViews", providers.getPageViews?.bind(providers), dayStart),
    runProvider("sources", providers.getSources?.bind(providers), dayStart),
  ]);

  const warnings: string[] = [];

  let revenueCents = 0;
  if (revenue.ok) {
    const cents = toCount(revenue.value);
    if (cents === null) warnings.push("revenue: provider returned an invalid amount");
    else revenueCents = cents;
  } else {
    warnings.push(revenue.warning);
  }
  const revenueOk = revenue.ok && toCount(revenue.value) !== null;

  let totalViews = 0;
  if (views.ok) {
    const count = toCount(views.value);
    if (count === null) warnings.push("pageViews: provider returned an invalid count");
    else totalViews = count;
  } else {
    warnings.push(views.warning);
  }
  const viewsOk = views.ok && toCount(views.value) !== null;

  let normalizedSources: SourceVisitors[] = [];
  let sourcesOk = false;
  if (sources.ok) {
    if (Array.isArray(sources.value)) {
      normalizedSources = normalizeSources(sources.value);
      sourcesOk = true;
    } else {
      warnings.push("sources: provider returned an invalid list");
    }
  } else {
    warnings.push(sources.warning);
  }

  const base = {
    userCount,
    paidUserCount,
    userDelta: signups,
    paidUserDelta: paidUserCount - (previous?.paidUserCount ?? 0),
  };
  const create: DailyStatsData & { date: Date } = {
    date: dayStart,
    ...base,
    totalViews,
    prevDayViewsChangePercent: viewsChangePercent(totalViews, previous?.totalViews ?? null),
    totalRevenue: revenueCents / 100,
  };
  // On re-runs, only overwrite provider-backed columns when the provider actually answered,
  // so a transient Stripe/Plausible outage cannot erase a previously stored good value.
  const update: Partial<DailyStatsData> = { ...base };
  if (viewsOk) {
    update.totalViews = create.totalViews;
    update.prevDayViewsChangePercent = create.prevDayViewsChangePercent;
  }
  if (revenueOk) update.totalRevenue = create.totalRevenue;

  const row = await db.dailyStats.upsert({
    where: { date: dayStart },
    create,
    update,
    select: { id: true },
  });

  if (sourcesOk) {
    for (const source of normalizedSources) {
      await db.pageViewSource.upsert({
        where: { date_name: { date: dayStart, name: source.name } },
        create: { date: dayStart, name: source.name, visitors: source.visitors, dailyStatsId: row.id },
        update: { visitors: source.visitors, dailyStatsId: row.id },
      });
    }
  }

  return {
    date: formatUtcDate(dayStart),
    userCount,
    signups,
    paidUserCount,
    revenueCents,
    totalViews,
    sourcesStored: sourcesOk ? normalizedSources.length : 0,
    warnings,
  };
}
