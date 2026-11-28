import { describe, expect, it } from "vitest";
import { buildProvidersFromEnv } from "./index";
import {
  buildPageViewsUrl,
  buildSourcesUrl,
  createPlausibleProvider,
  parsePageViews,
  parseSources,
  plausibleConfigFromEnv,
} from "./plausible";
import { analyticsScriptConfig } from "./scripts";
import { createRevenueProvider, dayRangeUnix, sumChargesCents, type ChargeLike } from "./stripe-revenue";

const charge = (over: Partial<ChargeLike> = {}): ChargeLike => ({
  paid: true,
  status: "succeeded",
  amount_captured: 1000,
  amount_refunded: 0,
  currency: "usd",
  ...over,
});

describe("sumChargesCents", () => {
  it("sums paid, succeeded charges net of refunds", () => {
    expect(
      sumChargesCents([
        charge(),
        charge({ amount_captured: 2500, amount_refunded: 500 }),
        charge({ paid: false }),
        charge({ status: "failed" }),
        charge({ currency: "eur" }),
        charge({ amount_captured: 100, amount_refunded: 900 }), // over-refund never goes negative
      ]),
    ).toBe(3000);
  });
  it("is case-insensitive on currency and handles empty input", () => {
    expect(sumChargesCents([charge({ currency: "USD" })], "usd")).toBe(1000);
    expect(sumChargesCents([])).toBe(0);
    expect(sumChargesCents([charge({ currency: "eur" })], "EUR")).toBe(1000);
  });
});

describe("dayRangeUnix / createRevenueProvider", () => {
  it("covers exactly one UTC day", () => {
    const range = dayRangeUnix(new Date("2026-03-10T15:00:00Z"));
    expect(range.gte).toBe(Date.UTC(2026, 2, 10) / 1000);
    expect(range.lt - range.gte).toBe(86_400);
  });
  it("passes the day range to the lister and sums the result", async () => {
    let seen: { gte: number; lt: number } | undefined;
    const provider = createRevenueProvider(async (range) => {
      seen = range;
      return [charge(), charge({ amount_captured: 250 })];
    });
    expect(await provider(new Date("2026-03-10T00:00:00Z"))).toBe(1250);
    expect(seen?.gte).toBe(Date.UTC(2026, 2, 10) / 1000);
  });
});

describe("plausible", () => {
  const config = { apiKey: "k", siteId: "example.com", baseUrl: "https://stats.example.com" };

  it("reads config from env only when key and site id are both set", () => {
    expect(plausibleConfigFromEnv({})).toBeUndefined();
    expect(plausibleConfigFromEnv({ PLAUSIBLE_API_KEY: "k" })).toBeUndefined();
    expect(plausibleConfigFromEnv({ PLAUSIBLE_API_KEY: "k", PLAUSIBLE_SITE_ID: "s" })).toEqual({
      apiKey: "k",
      siteId: "s",
      baseUrl: "https://plausible.io",
    });
    expect(
      plausibleConfigFromEnv({ PLAUSIBLE_API_KEY: "k", PLAUSIBLE_SITE_ID: "s", PLAUSIBLE_BASE_URL: "https://p.test//" })
        ?.baseUrl,
    ).toBe("https://p.test");
  });

  it("builds query URLs for one UTC day", () => {
    const date = new Date("2026-03-10T00:00:00Z");
    const views = new URL(buildPageViewsUrl(config, date));
    expect(views.origin + views.pathname).toBe("https://stats.example.com/api/v1/stats/aggregate");
    expect(views.searchParams.get("date")).toBe("2026-03-10");
    expect(views.searchParams.get("period")).toBe("day");
    expect(views.searchParams.get("metrics")).toBe("pageviews");
    const sources = new URL(buildSourcesUrl(config, date));
    expect(sources.pathname).toBe("/api/v1/stats/breakdown");
    expect(sources.searchParams.get("property")).toBe("visit:source");
  });

  it("parses fixture payloads", () => {
    expect(parsePageViews({ results: { pageviews: { value: 412 } } })).toBe(412);
    expect(() => parsePageViews({ results: {} })).toThrow();
    expect(() => parsePageViews(null)).toThrow();
    expect(
      parseSources({
        results: [
          { source: "Google", visitors: 120 },
          { source: "Direct / None", visitors: "55" },
          { source: 5, visitors: 1 },
          { visitors: 3 },
          null,
        ],
      }),
    ).toEqual([
      { name: "Google", visitors: 120 },
      { name: "Direct / None", visitors: 55 },
    ]);
    expect(() => parseSources({ results: "x" })).toThrow();
  });

  it("uses the injected fetch, sends the bearer key and surfaces HTTP errors", async () => {
    const calls: { url: string; auth?: string }[] = [];
    const ok = createPlausibleProvider(config, async (url, init) => {
      calls.push({ url, auth: init.headers.Authorization });
      return { ok: true, status: 200, json: async () => ({ results: { pageviews: { value: 7 } } }) };
    });
    expect(await ok.getPageViews(new Date("2026-03-10T00:00:00Z"))).toBe(7);
    expect(calls[0]?.auth).toBe("Bearer k");

    const bad = createPlausibleProvider(config, async () => ({ ok: false, status: 401, json: async () => ({}) }));
    await expect(bad.getSources(new Date())).rejects.toThrow("401");
  });
});

describe("analyticsScriptConfig", () => {
  it("renders nothing without env", () => {
    expect(analyticsScriptConfig({})).toEqual({});
  });
  it("enables GA and Plausible from env, rejecting malformed values", () => {
    expect(
      analyticsScriptConfig({ NEXT_PUBLIC_GA_MEASUREMENT_ID: "G-ABC1234567", NEXT_PUBLIC_PLAUSIBLE_DOMAIN: "clipalchemy.app" }),
    ).toEqual({
      ga: { measurementId: "G-ABC1234567" },
      plausible: { domain: "clipalchemy.app", src: "https://plausible.io/js/script.js" },
    });
    expect(analyticsScriptConfig({ NEXT_PUBLIC_GA_MEASUREMENT_ID: "G-1');alert(1)//" })).toEqual({});
    expect(analyticsScriptConfig({ NEXT_PUBLIC_PLAUSIBLE_DOMAIN: '"><script>' })).toEqual({});
    expect(
      analyticsScriptConfig({
        NEXT_PUBLIC_PLAUSIBLE_DOMAIN: "a.com",
        NEXT_PUBLIC_PLAUSIBLE_SCRIPT_SRC: "http://insecure.test/s.js",
      }).plausible?.src,
    ).toBe("https://plausible.io/js/script.js");
  });
});

describe("buildProvidersFromEnv", () => {
  it("omits unconfigured providers", () => {
    expect(buildProvidersFromEnv({})).toEqual({});
  });
  it("includes each provider whose env is set", () => {
    const all = buildProvidersFromEnv({
      STRIPE_SECRET_KEY: "sk_test_x",
      PLAUSIBLE_API_KEY: "k",
      PLAUSIBLE_SITE_ID: "s",
    });
    expect(Object.keys(all).sort()).toEqual(["getPageViews", "getRevenueCents", "getSources"]);
  });
});
