import { describe, expect, it } from "vitest";
import {
  applyCreditDelta,
  buildSeries,
  buildUserSearchWhere,
  canSetAdminFlag,
  formatDelta,
  parseCreditDelta,
  parseUsersQuery,
  safeUsersReturnTo,
  scaleBars,
  statsAreStale,
  sumLast,
  totalPages,
  usersHref,
  withNotice,
  type StatsRow,
} from "./admin-logic";

describe("parseUsersQuery", () => {
  it("defaults to page 1 with no filter", () => {
    expect(parseUsersQuery({})).toEqual({ q: "", page: 1, skip: 0, take: 20 });
  });
  it("parses q and page, trimming and clamping", () => {
    expect(parseUsersQuery({ q: "  ada ", page: "3" })).toMatchObject({ q: "ada", page: 3, skip: 40 });
    expect(parseUsersQuery({ q: "x".repeat(500) }).q).toHaveLength(100);
    expect(parseUsersQuery({ q: ["first", "second"] }).q).toBe("first");
  });
  it("falls back on garbage pages", () => {
    for (const page of ["0", "-1", "abc", "1.5", "", "1e3"]) {
      expect(parseUsersQuery({ page }).page).toBe(1);
    }
    expect(parseUsersQuery({ page: "99999999999" }).page).toBe(100_000);
  });
});

describe("user search + paging helpers", () => {
  it("builds a case-insensitive email/name filter, or none when blank", () => {
    expect(buildUserSearchWhere("")).toBeUndefined();
    expect(buildUserSearchWhere("ada")).toEqual({
      OR: [
        { email: { contains: "ada", mode: "insensitive" } },
        { name: { contains: "ada", mode: "insensitive" } },
      ],
    });
  });
  it("computes page counts and hrefs", () => {
    expect(totalPages(0)).toBe(1);
    expect(totalPages(20)).toBe(1);
    expect(totalPages(21)).toBe(2);
    expect(usersHref("", 1)).toBe("/admin/users");
    expect(usersHref("a b", 2)).toBe("/admin/users?q=a+b&page=2");
  });
});

describe("parseCreditDelta / applyCreditDelta", () => {
  it("accepts whole numbers within bounds", () => {
    expect(parseCreditDelta("5")).toEqual({ ok: true, delta: 5 });
    expect(parseCreditDelta(" -3 ")).toEqual({ ok: true, delta: -3 });
    expect(parseCreditDelta("+10")).toEqual({ ok: true, delta: 10 });
  });
  it("rejects non-integers, zero, huge values and non-strings", () => {
    for (const bad of ["", "0", "1.5", "abc", "1e3", "2000000", "-2000000", "12345678", null, 5, undefined]) {
      expect(parseCreditDelta(bad).ok).toBe(false);
    }
  });
  it("floors the balance at zero", () => {
    expect(applyCreditDelta(3, 5)).toBe(8);
    expect(applyCreditDelta(3, -2)).toBe(1);
    expect(applyCreditDelta(3, -50)).toBe(0);
    expect(applyCreditDelta(0, -1)).toBe(0);
  });
});

describe("canSetAdminFlag", () => {
  it("blocks only self-demotion", () => {
    expect(canSetAdminFlag({ actorId: "a", targetId: "a", makeAdmin: false })).toEqual({
      ok: false,
      error: "self_demotion",
    });
    expect(canSetAdminFlag({ actorId: "a", targetId: "a", makeAdmin: true })).toEqual({ ok: true });
    expect(canSetAdminFlag({ actorId: "a", targetId: "b", makeAdmin: false })).toEqual({ ok: true });
    expect(canSetAdminFlag({ actorId: "a", targetId: "b", makeAdmin: true })).toEqual({ ok: true });
  });
});

describe("redirect helpers", () => {
  it("only allows /admin/users targets", () => {
    expect(safeUsersReturnTo("/admin/users?q=a&page=2")).toBe("/admin/users?q=a&page=2");
    for (const bad of ["//evil.com", "https://evil.com", "/admin", "/admin/users/../x", "/admin/usersx", 5, undefined, "/admin/users#x"]) {
      expect(safeUsersReturnTo(bad)).toBe("/admin/users");
    }
  });
  it("adds a notice, preserving existing params", () => {
    expect(withNotice("/admin/users?q=a", "credits_updated")).toBe("/admin/users?q=a&notice=credits_updated");
    expect(withNotice("/admin/users?notice=x", "y")).toBe("/admin/users?notice=y");
  });
});

const row = (date: string, over: Partial<StatsRow> = {}): StatsRow => ({
  date: new Date(`${date}T00:00:00Z`),
  totalViews: 0,
  userCount: 0,
  userDelta: 0,
  paidUserCount: 0,
  paidUserDelta: 0,
  totalRevenue: 0,
  prevDayViewsChangePercent: "0",
  ...over,
});

describe("buildSeries / sumLast", () => {
  const end = new Date("2026-03-10T00:00:00Z");
  const series = buildSeries(
    [row("2026-03-10", { totalViews: 100, userDelta: 2, totalRevenue: 9.5 }), row("2026-03-08", { totalViews: 50 })],
    end,
    5,
  );
  it("returns one point per day, oldest first, with gaps zero-filled", () => {
    expect(series.map((p) => p.date)).toEqual(["2026-03-06", "2026-03-07", "2026-03-08", "2026-03-09", "2026-03-10"]);
    expect(series.map((p) => p.views)).toEqual([0, 0, 50, 0, 100]);
    expect(series.map((p) => p.hasData)).toEqual([false, false, true, false, true]);
  });
  it("sums trailing windows", () => {
    expect(sumLast(series, 2, (p) => p.views)).toBe(100);
    expect(sumLast(series, 5, (p) => p.views)).toBe(150);
    expect(sumLast(series, 30, (p) => p.revenue)).toBe(9.5);
  });
});

describe("scaleBars", () => {
  it("scales to the tallest bar", () => {
    expect(scaleBars([0, 50, 100])).toEqual([0, 50, 100]);
    expect(scaleBars([1, 1000])).toEqual([2, 100]); // tiny non-zero values stay visible
  });
  it("handles empty and all-zero input", () => {
    expect(scaleBars([])).toEqual([]);
    expect(scaleBars([0, 0])).toEqual([0, 0]);
  });
});

describe("statsAreStale", () => {
  const now = new Date("2026-03-10T12:00:00Z");
  it("is stale with no data", () => expect(statsAreStale(null, now)).toBe(true));
  it("is fresh when the newest row is yesterday or the day before", () => {
    expect(statsAreStale(new Date("2026-03-09T00:00:00Z"), now)).toBe(false);
    expect(statsAreStale(new Date("2026-03-08T00:00:00Z"), now)).toBe(false);
  });
  it("is stale when 3+ days behind", () => {
    expect(statsAreStale(new Date("2026-03-07T00:00:00Z"), now)).toBe(true);
  });
});

describe("formatDelta", () => {
  it("signs positives", () => {
    expect(formatDelta(3)).toBe("+3");
    expect(formatDelta(-2)).toBe("-2");
    expect(formatDelta(0)).toBe("0");
  });
});
