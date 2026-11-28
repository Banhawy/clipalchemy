import { describe, expect, it } from "vitest";
import { PLANS } from "@clipalchemy/db";
import {
  PLAN_CARDS,
  PLAN_IDS,
  PRICE_ID_ENV,
  buildPriceIdToPlan,
  parsePlanId,
  priceIdForPlan,
  stripeModeFor,
} from "./plans";
import { getPricingState, planLabelFor } from "./pricing-state";

const env = {
  STRIPE_PRICE_ID_HOBBY: "price_hobby",
  STRIPE_PRICE_ID_PRO: " price_pro ",
  STRIPE_PRICE_ID_CREDITS10: "price_credits",
};

describe("plan catalogue", () => {
  it("has one card per PLANS entry, in order, with PLANS names", () => {
    expect(PLAN_CARDS.map((c) => c.id)).toEqual(Object.keys(PLANS));
    for (const card of PLAN_CARDS) expect(card.name).toBe(PLANS[card.id].name);
  });

  it("has an env var per plan", () => {
    expect(Object.keys(PRICE_ID_ENV).sort()).toEqual([...PLAN_IDS].sort());
  });

  it("only subscription plans show a period", () => {
    for (const card of PLAN_CARDS) {
      expect(card.period === "/month").toBe(PLANS[card.id].effect.kind === "subscription");
    }
  });
});

describe("parsePlanId / stripeModeFor", () => {
  it("accepts known plan ids only", () => {
    expect(parsePlanId("pro")).toBe("pro");
    for (const bad of ["Pro", "enterprise", "", "__proto__", "toString", null, undefined, 3, {}]) {
      expect(parsePlanId(bad)).toBeNull();
    }
  });

  it("maps subscriptions to subscription mode and credit packs to payment mode", () => {
    expect(stripeModeFor("hobby")).toBe("subscription");
    expect(stripeModeFor("pro")).toBe("subscription");
    expect(stripeModeFor("credits10")).toBe("payment");
  });
});

describe("price id mapping", () => {
  it("reads and trims price ids per plan; unset/blank is null", () => {
    expect(priceIdForPlan("pro", env)).toBe("price_pro");
    expect(priceIdForPlan("hobby", {})).toBeNull();
    expect(priceIdForPlan("hobby", { STRIPE_PRICE_ID_HOBBY: "  " })).toBeNull();
  });

  it("buildPriceIdToPlan inverts the env mapping", () => {
    expect(buildPriceIdToPlan(env)).toEqual({
      price_hobby: "hobby",
      price_pro: "pro",
      price_credits: "credits10",
    });
  });

  it("omits plans without a configured price id", () => {
    expect(buildPriceIdToPlan({ STRIPE_PRICE_ID_PRO: "price_pro" })).toEqual({ price_pro: "pro" });
    expect(buildPriceIdToPlan({})).toEqual({});
  });
});

describe("pricing state", () => {
  it("signed out: nothing personal", () => {
    expect(getPricingState(null)).toMatchObject({ signedIn: false, subscribed: false, outOfCredits: false });
  });

  it("free user with credits", () => {
    const s = getPricingState({ credits: 2, subscriptionPlan: null, subscriptionStatus: null });
    expect(s).toMatchObject({ subscribed: false, canManage: false, credits: 2, outOfCredits: false, planLabel: "Free" });
  });

  it("alerts when out of credits and not subscribed", () => {
    expect(getPricingState({ credits: 0, subscriptionPlan: null, subscriptionStatus: null }).outOfCredits).toBe(true);
  });

  it("subscribed users are never out of credits and can manage", () => {
    const s = getPricingState({ credits: 0, subscriptionPlan: "pro", subscriptionStatus: "active" });
    expect(s).toMatchObject({ subscribed: true, canManage: true, outOfCredits: false, currentPlanId: "pro", planLabel: "Pro" });
  });

  it("cancel_at_period_end stays subscribed; past_due can manage but is not subscribed", () => {
    const cancelling = getPricingState({ credits: 0, subscriptionPlan: "hobby", subscriptionStatus: "cancel_at_period_end" });
    expect(cancelling.subscribed).toBe(true);
    expect(cancelling.planLabel).toBe("Hobby (cancels at period end)");
    const pastDue = getPricingState({ credits: 0, subscriptionPlan: "hobby", subscriptionStatus: "past_due" });
    expect(pastDue).toMatchObject({ subscribed: false, canManage: true, outOfCredits: true });
  });

  it("a deleted subscription is Free again", () => {
    expect(planLabelFor({ subscriptionPlan: "pro", subscriptionStatus: "deleted" })).toBe("Free");
  });
});
