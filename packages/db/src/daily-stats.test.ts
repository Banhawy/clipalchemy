import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import {
  computeDailyStats,
  normalizeSources,
  parseUtcDateParam,
  startOfUtcDay,
  viewsChangePercent,
  yesterdayUtc,
  type DailyStatsData,
  type DailyStatsDb,
  type DailyStatsProviders,
  type DailyStatsUserWhere,
} from "./daily-stats";
import { SUBSCRIBED_STATUSES, SUBSCRIPTION_STATUSES, isSubscribed } from "./subscription";

// Compile-time only: the real Prisma client must satisfy the injectable interface.
export function _prismaSatisfiesDailyStatsDb(prisma: PrismaClient): DailyStatsDb {
  return prisma;
}

interface FakeUser {
  createdAt: Date;
  subscriptionStatus: string | null;
}

function fakeDb(users: FakeUser[], previous: { totalViews: number; paidUserCount: number } | null = null) {
  const rows = new Map<number, DailyStatsData & { date: Date }>();
  const sources = new Map<string, { visitors: number; dailyStatsId: number }>();
  let nextId = 1;
  const upserts: number[] = [];

  const matches = (u: FakeUser, where: DailyStatsUserWhere) => {
    const { createdAt, subscriptionStatus } = where;
    if (createdAt?.gte && u.createdAt < createdAt.gte) return false;
    if (createdAt?.lt && u.createdAt >= createdAt.lt) return false;
    if (subscriptionStatus && !(u.subscriptionStatus && subscriptionStatus.in.includes(u.subscriptionStatus))) {
      return false;
    }
    return true;
  };

  const db: DailyStatsDb = {
    user: { count: async ({ where }) => users.filter((u) => matches(u, where)).length },
    dailyStats: {
      findUnique: async () => previous,
      upsert: async ({ where, create, update }) => {
        const existing = [...rows.entries()].find(([, r]) => r.date.getTime() === where.date.getTime());
        if (existing) {
          Object.assign(existing[1], update);
          upserts.push(existing[0]);
          return { id: existing[0] };
        }
        const id = nextId++;
        rows.set(id, { ...create });
        upserts.push(id);
        return { id };
      },
    },
    pageViewSource: {
      upsert: async ({ where, create, update }) => {
        const key = `${where.date_name.date.toISOString()}|${where.date_name.name}`;
        const existing = sources.get(key);
        if (existing) Object.assign(existing, update);
        else sources.set(key, { visitors: create.visitors, dailyStatsId: create.dailyStatsId });
      },
    },
  };
  return { db, rows, sources, upserts };
}

const DAY = new Date("2026-03-10T00:00:00.000Z");
const users: FakeUser[] = [
  { createdAt: new Date("2026-03-01T10:00:00Z"), subscriptionStatus: "active" },
  { createdAt: new Date("2026-03-10T00:00:00Z"), subscriptionStatus: null }, // first instant of the day
  { createdAt: new Date("2026-03-10T23:59:59Z"), subscriptionStatus: "cancel_at_period_end" },
  { createdAt: new Date("2026-03-11T00:00:00Z"), subscriptionStatus: "past_due" }, // after the day
  { createdAt: new Date("2026-02-01T00:00:00Z"), subscriptionStatus: "deleted" },
];

const goodProviders: DailyStatsProviders = {
  getRevenueCents: async () => 12_345,
  getPageViews: async () => 200,
  getSources: async () => [
    { name: "Google", visitors: 30 },
    { name: "Direct / None", visitors: 50 },
  ],
};

describe("computeDailyStats", () => {
  it("counts users, signups and paying users for the day and stores everything", async () => {
    const { db, rows, sources } = fakeDb(users, { totalViews: 100, paidUserCount: 1 });
    const result = await computeDailyStats({ db, date: DAY, providers: goodProviders });

    expect(result).toEqual({
      date: "2026-03-10",
      userCount: 4, // everyone created before 2026-03-11
      signups: 2,
      paidUserCount: 2, // active + cancel_at_period_end
      revenueCents: 12_345,
      totalViews: 200,
      sourcesStored: 2,
      warnings: [],
    });
    const [row] = [...rows.values()];
    expect(row).toMatchObject({
      date: DAY,
      userCount: 4,
      userDelta: 2,
      paidUserCount: 2,
      paidUserDelta: 1,
      totalViews: 200,
      prevDayViewsChangePercent: "100",
      totalRevenue: 123.45,
    });
    expect(sources.size).toBe(2);
  });

  it("is idempotent for the same date", async () => {
    const { db, rows, sources, upserts } = fakeDb(users);
    await computeDailyStats({ db, date: DAY, providers: goodProviders });
    await computeDailyStats({ db, date: new Date("2026-03-10T17:30:00Z"), providers: goodProviders });
    expect(rows.size).toBe(1);
    expect(sources.size).toBe(2);
    expect(upserts).toEqual([1, 1]);
  });

  it("degrades failing providers to zero, reports warnings and never throws", async () => {
    const { db, rows, sources } = fakeDb(users);
    const result = await computeDailyStats({
      db,
      date: DAY,
      providers: {
        getRevenueCents: async () => {
          throw new Error("stripe\n down");
        },
        getPageViews: async () => {
          throw "plausible exploded";
        },
        getSources: async () => {
          throw new Error("boom");
        },
      },
    });
    expect(result.revenueCents).toBe(0);
    expect(result.totalViews).toBe(0);
    expect(result.sourcesStored).toBe(0);
    expect(result.warnings).toEqual([
      "revenue: stripe down",
      "pageViews: plausible exploded",
      "sources: boom",
    ]);
    expect(result.userCount).toBe(4); // DB-backed metrics still computed
    expect(rows.size).toBe(1);
    expect(sources.size).toBe(0);
  });

  it("reports unconfigured providers as warnings", async () => {
    const { db } = fakeDb(users);
    const result = await computeDailyStats({ db, date: DAY, providers: {} });
    expect(result.warnings).toEqual([
      "revenue: provider not configured",
      "pageViews: provider not configured",
      "sources: provider not configured",
    ]);
  });

  it("treats invalid provider values as failures", async () => {
    const { db } = fakeDb(users);
    const result = await computeDailyStats({
      db,
      date: DAY,
      providers: {
        getRevenueCents: async () => Number.NaN,
        getPageViews: async () => -5,
        getSources: async () => "nope" as unknown as [],
      },
    });
    expect(result.warnings).toHaveLength(3);
    expect(result.revenueCents).toBe(0);
    expect(result.totalViews).toBe(0);
  });

  it("does not overwrite previously stored metrics when a provider fails on a re-run", async () => {
    const { db, rows } = fakeDb(users);
    await computeDailyStats({ db, date: DAY, providers: goodProviders });
    await computeDailyStats({ db, date: DAY, providers: {} });
    const [row] = [...rows.values()];
    expect(row?.totalViews).toBe(200);
    expect(row?.totalRevenue).toBe(123.45);
  });

  it("uses the full paying count as delta when there is no previous row", async () => {
    const { db, rows } = fakeDb(users, null);
    await computeDailyStats({ db, date: DAY, providers: goodProviders });
    const [row] = [...rows.values()];
    expect(row?.paidUserDelta).toBe(2);
    expect(row?.prevDayViewsChangePercent).toBe("0");
  });
});

describe("paying-user statuses", () => {
  it("count query matches isSubscribed for every known status", () => {
    for (const status of SUBSCRIPTION_STATUSES) {
      expect((SUBSCRIBED_STATUSES as readonly string[]).includes(status)).toBe(
        isSubscribed({ subscriptionStatus: status }),
      );
    }
  });
});

describe("normalizeSources", () => {
  it("merges duplicates, drops junk, sorts desc and caps", () => {
    expect(
      normalizeSources([
        { name: " Google ", visitors: 5 },
        { name: "Google", visitors: 7 },
        { name: "", visitors: 9 },
        { name: "Bad", visitors: -1 },
        { name: "NaN", visitors: Number.NaN },
        { name: "Reddit", visitors: "20" as unknown as number },
      ]),
    ).toEqual([
      { name: "Reddit", visitors: 20 },
      { name: "Google", visitors: 12 },
    ]);
    const many = Array.from({ length: 80 }, (_, i) => ({ name: `s${i}`, visitors: i }));
    expect(normalizeSources(many)).toHaveLength(50);
  });
});

describe("viewsChangePercent", () => {
  it("computes whole-number change and guards zeros", () => {
    expect(viewsChangePercent(150, 100)).toBe("50");
    expect(viewsChangePercent(50, 100)).toBe("-50");
    expect(viewsChangePercent(0, 100)).toBe("0");
    expect(viewsChangePercent(10, 0)).toBe("0");
    expect(viewsChangePercent(10, null)).toBe("0");
  });
});

describe("date helpers", () => {
  it("startOfUtcDay and yesterdayUtc", () => {
    expect(startOfUtcDay(new Date("2026-03-10T23:59:59Z")).toISOString()).toBe("2026-03-10T00:00:00.000Z");
    expect(yesterdayUtc(new Date("2026-03-01T00:05:00Z")).toISOString()).toBe("2026-02-28T00:00:00.000Z");
  });

  it("parseUtcDateParam accepts real dates only", () => {
    expect(parseUtcDateParam("2026-03-10")?.toISOString()).toBe("2026-03-10T00:00:00.000Z");
    expect(parseUtcDateParam("2024-02-29")).not.toBeNull();
    for (const bad of ["2026-02-30", "2026-13-01", "2026-3-1", "20260310", "", "2026-03-10T00:00:00Z", null, 5]) {
      expect(parseUtcDateParam(bad)).toBeNull();
    }
  });
});
