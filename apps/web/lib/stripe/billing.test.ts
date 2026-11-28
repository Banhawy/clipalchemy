import { describe, expect, it, vi } from "vitest";
import {
  BillingNotConfiguredError,
  buildCheckoutUrls,
  openPortalFlow,
  resolveBaseUrl,
  startCheckoutFlow,
  type BillingDeps,
  type BillingUser,
  type CheckoutSessionParams,
} from "./billing";

const env = {
  STRIPE_PRICE_ID_HOBBY: "price_hobby",
  STRIPE_PRICE_ID_PRO: "price_pro",
  STRIPE_PRICE_ID_CREDITS10: "price_credits",
};

function fakeDeps(user: BillingUser | null, overrides: Partial<BillingDeps> = {}) {
  const checkoutCalls: CheckoutSessionParams[] = [];
  const portalCalls: { customerId: string; returnUrl: string }[] = [];
  const createCustomer = vi.fn(async () => ({ id: "cus_new" }));
  const claimCustomerId = vi.fn(async (_u: string, id: string) => id);
  const deps: BillingDeps = {
    env,
    baseUrl: "https://app.example.com",
    getUser: async () => user,
    claimCustomerId,
    stripe: {
      createCustomer,
      createCheckoutSession: async (p) => {
        checkoutCalls.push(p);
        return { url: "https://checkout.stripe.test/s_1" };
      },
      createPortalSession: async (a) => {
        portalCalls.push(a);
        return { url: "https://billing.stripe.test/p_1" };
      },
    },
    ...overrides,
  };
  return { deps, checkoutCalls, portalCalls, createCustomer, claimCustomerId };
}

const freeUser: BillingUser = { email: "a@b.co", name: "Ada", paymentProcessorUserId: null };

describe("resolveBaseUrl", () => {
  it("prefers NEXT_PUBLIC_APP_URL (origin only, no trailing slash/path)", () => {
    expect(resolveBaseUrl("https://clip.example.com/", { origin: "https://other.test" })).toBe(
      "https://clip.example.com",
    );
    expect(resolveBaseUrl("https://clip.example.com/some/path")).toBe("https://clip.example.com");
  });

  it("falls back to the request origin, then host + proto, then localhost", () => {
    expect(resolveBaseUrl(undefined, { origin: "https://o.test" })).toBe("https://o.test");
    expect(resolveBaseUrl("", { host: "h.test", proto: "https" })).toBe("https://h.test");
    expect(resolveBaseUrl(undefined, { host: "localhost:3104", proto: "http" })).toBe("http://localhost:3104");
    expect(resolveBaseUrl(undefined, {})).toBe("http://localhost:3000");
  });

  it("ignores invalid or non-http values", () => {
    expect(resolveBaseUrl("not a url", { origin: "https://o.test" })).toBe("https://o.test");
    expect(resolveBaseUrl("javascript:alert(1)", {})).toBe("http://localhost:3000");
  });
});

describe("buildCheckoutUrls", () => {
  it("returns pricing URLs flagged success/canceled", () => {
    expect(buildCheckoutUrls("https://x.test")).toEqual({
      successUrl: "https://x.test/pricing?checkout=success",
      cancelUrl: "https://x.test/pricing?checkout=canceled",
    });
  });
});

describe("startCheckoutFlow", () => {
  it("rejects an unknown plan without touching Stripe or the DB", async () => {
    const getUser = vi.fn(async () => freeUser);
    const { deps, createCustomer } = fakeDeps(freeUser, { getUser });
    expect(await startCheckoutFlow({ userId: "u1", planId: "enterprise" }, deps)).toEqual({
      ok: false,
      code: "invalid_plan",
    });
    expect(getUser).not.toHaveBeenCalled();
    expect(createCustomer).not.toHaveBeenCalled();
  });

  it("reports not_configured when the plan's price id env var is unset", async () => {
    const { deps, createCustomer } = fakeDeps(freeUser, { env: {} });
    expect(await startCheckoutFlow({ userId: "u1", planId: "pro" }, deps)).toEqual({
      ok: false,
      code: "not_configured",
    });
    expect(createCustomer).not.toHaveBeenCalled();
  });

  it("needs an email", async () => {
    const { deps } = fakeDeps({ ...freeUser, email: null });
    expect(await startCheckoutFlow({ userId: "u1", planId: "pro" }, deps)).toEqual({ ok: false, code: "no_email" });
    expect(await startCheckoutFlow({ userId: "u1", planId: "pro" }, fakeDeps(null).deps)).toEqual({
      ok: false,
      code: "no_email",
    });
  });

  it("creates + stores a customer for a new user, then a subscription-mode session", async () => {
    const { deps, checkoutCalls, createCustomer, claimCustomerId } = fakeDeps(freeUser);
    const result = await startCheckoutFlow({ userId: "u1", planId: "pro" }, deps);
    expect(result).toEqual({ ok: true, url: "https://checkout.stripe.test/s_1" });
    expect(createCustomer).toHaveBeenCalledWith({ email: "a@b.co", name: "Ada", userId: "u1" });
    expect(claimCustomerId).toHaveBeenCalledWith("u1", "cus_new");
    expect(checkoutCalls).toEqual([
      {
        customerId: "cus_new",
        mode: "subscription",
        priceId: "price_pro",
        planId: "pro",
        userId: "u1",
        successUrl: "https://app.example.com/pricing?checkout=success",
        cancelUrl: "https://app.example.com/pricing?checkout=canceled",
        automaticTax: false,
      },
    ]);
  });

  it("reuses the stored customer and uses payment mode for credit packs", async () => {
    const { deps, checkoutCalls, createCustomer } = fakeDeps({ ...freeUser, paymentProcessorUserId: "cus_old" });
    await startCheckoutFlow({ userId: "u1", planId: "credits10" }, deps);
    expect(createCustomer).not.toHaveBeenCalled();
    expect(checkoutCalls[0]).toMatchObject({ customerId: "cus_old", mode: "payment", priceId: "price_credits" });
  });

  it("uses the customer id that won a concurrent claim", async () => {
    const { deps, checkoutCalls } = fakeDeps(freeUser, { claimCustomerId: async () => "cus_winner" });
    await startCheckoutFlow({ userId: "u1", planId: "hobby" }, deps);
    expect(checkoutCalls[0]!.customerId).toBe("cus_winner");
  });

  it("enables automatic tax only when STRIPE_AUTOMATIC_TAX=true", async () => {
    const { deps, checkoutCalls } = fakeDeps(freeUser, { env: { ...env, STRIPE_AUTOMATIC_TAX: "true" } });
    await startCheckoutFlow({ userId: "u1", planId: "hobby" }, deps);
    expect(checkoutCalls[0]!.automaticTax).toBe(true);
  });

  it("maps Stripe failures to stripe_error (logged) and missing config to not_configured", async () => {
    const log = vi.fn();
    const boom = fakeDeps(freeUser, { log });
    boom.deps.stripe.createCustomer = async () => {
      throw new Error("network");
    };
    expect(await startCheckoutFlow({ userId: "u1", planId: "pro" }, boom.deps)).toEqual({
      ok: false,
      code: "stripe_error",
    });
    expect(log).toHaveBeenCalled();

    const unconfigured = fakeDeps(freeUser);
    unconfigured.deps.stripe.createCustomer = async () => {
      throw new BillingNotConfiguredError("no key");
    };
    expect(await startCheckoutFlow({ userId: "u1", planId: "pro" }, unconfigured.deps)).toEqual({
      ok: false,
      code: "not_configured",
    });
  });

  it("fails when Stripe returns a session without a url", async () => {
    const { deps } = fakeDeps(freeUser);
    deps.stripe.createCheckoutSession = async () => ({ url: null });
    expect(await startCheckoutFlow({ userId: "u1", planId: "pro" }, deps)).toEqual({
      ok: false,
      code: "stripe_error",
    });
  });
});

describe("openPortalFlow", () => {
  it("needs an existing customer", async () => {
    expect(await openPortalFlow({ userId: "u1" }, fakeDeps(freeUser).deps)).toEqual({
      ok: false,
      code: "no_customer",
    });
    expect(await openPortalFlow({ userId: "u1" }, fakeDeps(null).deps)).toEqual({
      ok: false,
      code: "no_customer",
    });
  });

  it("opens the portal for the stored customer, returning to /account", async () => {
    const { deps, portalCalls } = fakeDeps({ ...freeUser, paymentProcessorUserId: "cus_old" });
    expect(await openPortalFlow({ userId: "u1" }, deps)).toEqual({
      ok: true,
      url: "https://billing.stripe.test/p_1",
    });
    expect(portalCalls).toEqual([{ customerId: "cus_old", returnUrl: "https://app.example.com/account" }]);
  });

  it("maps Stripe failures to stripe_error", async () => {
    const { deps } = fakeDeps({ ...freeUser, paymentProcessorUserId: "cus_old" });
    deps.stripe.createPortalSession = async () => {
      throw new Error("portal not configured");
    };
    expect(await openPortalFlow({ userId: "u1" }, deps)).toEqual({ ok: false, code: "stripe_error" });
  });
});
