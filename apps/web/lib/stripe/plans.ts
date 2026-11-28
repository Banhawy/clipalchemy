/**
 * Plan catalogue: display copy + env-driven Stripe price ids. Plan ids and what each plan DOES
 * (subscription vs. N credits) live in `PLANS` (`@clipalchemy/db`, the source of truth shared with
 * the webhook mapping); this file adds only presentation and the price-id wiring.
 */
import { PLANS, isPlanId, type PlanId } from "@clipalchemy/db";

export type StripeMode = "subscription" | "payment";
export type Env = Record<string, string | undefined>;

/** Env var holding the Stripe price id (`price_...`) of each plan. */
export const PRICE_ID_ENV: Record<PlanId, string> = {
  hobby: "STRIPE_PRICE_ID_HOBBY",
  pro: "STRIPE_PRICE_ID_PRO",
  credits10: "STRIPE_PRICE_ID_CREDITS10",
};

export interface PlanCard {
  id: PlanId;
  name: string;
  /** Display price (the real amount is whatever the Stripe price says). */
  price: string;
  /** Suffix shown after the price, e.g. `/month`; empty for one-time plans. */
  period: string;
  description: string;
  features: string[];
  highlight: boolean;
}

const COPY: Record<PlanId, Pick<PlanCard, "price" | "description" | "features" | "highlight">> = {
  hobby: {
    price: "$3.99",
    description: "All you need to get started",
    features: ["Unlimited analyses", "Basic support"],
    highlight: false,
  },
  pro: {
    price: "$9.99",
    description: "Our most popular plan",
    features: ["Unlimited analyses", "Priority customer support"],
    highlight: true,
  },
  credits10: {
    price: "$5.00",
    description: "One-time purchase of 10 credits for your account",
    features: ["One credit per completed analysis", "No expiration date"],
    highlight: false,
  },
};

export const PLAN_IDS = Object.keys(PLANS) as PlanId[];

export const PLAN_CARDS: readonly PlanCard[] = PLAN_IDS.map((id) => ({
  id,
  name: PLANS[id].name,
  period: PLANS[id].effect.kind === "subscription" ? "/month" : "",
  ...COPY[id],
}));

/** Validates untrusted input (form field / bound action argument). */
export function parsePlanId(value: unknown): PlanId | null {
  return typeof value === "string" && isPlanId(value) ? value : null;
}

/** Checkout Session mode for a plan (matches the old app: subscription ↔ subscription, credits ↔ payment). */
export function stripeModeFor(planId: PlanId): StripeMode {
  return PLANS[planId].effect.kind === "subscription" ? "subscription" : "payment";
}

/** The configured Stripe price id for a plan, or null when its env var is unset/blank. */
export function priceIdForPlan(planId: PlanId, env: Env): string | null {
  return env[PRICE_ID_ENV[planId]]?.trim() || null;
}

/**
 * Reverse map for `applyStripeEvent`: Stripe price id → plan id, built from env. Plans whose env
 * var is unset are omitted (an event for such a price then fails mapping with a clear message).
 */
export function buildPriceIdToPlan(env: Env): Record<string, PlanId> {
  const map: Record<string, PlanId> = {};
  for (const planId of PLAN_IDS) {
    const priceId = priceIdForPlan(planId, env);
    if (priceId) map[priceId] = planId;
  }
  return map;
}
