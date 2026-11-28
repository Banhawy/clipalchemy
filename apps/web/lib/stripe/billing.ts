/**
 * Checkout + customer-portal orchestration (framework-free). The server actions in
 * `app/actions/billing.ts` are thin wrappers; Stripe and the DB are injected so this is unit-tested
 * with fakes.
 */
import type { PlanId } from "@clipalchemy/db";
import {
  parsePlanId,
  priceIdForPlan,
  stripeModeFor,
  type Env,
  type StripeMode,
} from "./plans";

export type BillingErrorCode =
  | "invalid_plan"
  | "not_configured"
  | "no_email"
  | "no_customer"
  | "stripe_error";

export const BILLING_ERROR_MESSAGES: Record<BillingErrorCode, string> = {
  invalid_plan: "That plan does not exist.",
  not_configured: "Payments are not set up yet. Please try again later.",
  no_email: "Your account needs an email address to make a payment.",
  no_customer: "No billing account yet — purchase a plan first.",
  stripe_error: "We couldn't reach the payment provider. Please try again.",
};

export function isBillingErrorCode(value: unknown): value is BillingErrorCode {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(BILLING_ERROR_MESSAGES, value);
}

export type BillingResult = { ok: true; url: string } | { ok: false; code: BillingErrorCode };

/** Thrown by a deps implementation when Stripe/env is not configured. */
export class BillingNotConfiguredError extends Error {}

// --- pure helpers ---------------------------------------------------------

/**
 * Base URL for success/cancel/return links: `NEXT_PUBLIC_APP_URL` when set and valid, else the
 * request origin (`origin` header, or `x-forwarded-proto` + `host`), else localhost.
 */
export function resolveBaseUrl(
  appUrl: string | undefined,
  request: { origin?: string | null; host?: string | null; proto?: string | null } = {},
): string {
  const candidates = [
    appUrl,
    request.origin,
    request.host ? `${request.proto === "http" ? "http" : "https"}://${request.host}` : undefined,
  ];
  for (const candidate of candidates) {
    const trimmed = candidate?.trim();
    if (!trimmed) continue;
    try {
      const url = new URL(trimmed);
      if (url.protocol === "http:" || url.protocol === "https:") return url.origin;
    } catch {
      // fall through to the next candidate
    }
  }
  return "http://localhost:3000";
}

export function buildCheckoutUrls(baseUrl: string): { successUrl: string; cancelUrl: string } {
  return {
    successUrl: `${baseUrl}/pricing?checkout=success`,
    cancelUrl: `${baseUrl}/pricing?checkout=canceled`,
  };
}

export interface CheckoutSessionParams {
  customerId: string;
  mode: StripeMode;
  priceId: string;
  planId: PlanId;
  userId: string;
  successUrl: string;
  cancelUrl: string;
  automaticTax: boolean;
}

// --- injected dependencies -------------------------------------------------

export interface BillingUser {
  email: string | null;
  name: string | null;
  paymentProcessorUserId: string | null;
}

export interface BillingDeps {
  env: Env;
  baseUrl: string;
  getUser(userId: string): Promise<BillingUser | null>;
  /**
   * Persist the Stripe customer id on the user only if none is stored yet, and return the id that
   * ends up stored (the existing one if a concurrent request won).
   */
  claimCustomerId(userId: string, customerId: string): Promise<string>;
  stripe: {
    createCustomer(args: { email: string; name?: string; userId: string }): Promise<{ id: string }>;
    createCheckoutSession(params: CheckoutSessionParams): Promise<{ url: string | null }>;
    createPortalSession(args: { customerId: string; returnUrl: string }): Promise<{ url: string }>;
  };
  log?: (message: string, error: unknown) => void;
}

function fail(code: BillingErrorCode): BillingResult {
  return { ok: false, code };
}

function handleError(error: unknown, deps: BillingDeps): BillingResult {
  deps.log?.("billing: Stripe call failed", error);
  return fail(error instanceof BillingNotConfiguredError ? "not_configured" : "stripe_error");
}

/** Create (or reuse) the Stripe customer and a Checkout Session for `rawPlanId`. */
export async function startCheckoutFlow(
  input: { userId: string; planId: unknown },
  deps: BillingDeps,
): Promise<BillingResult> {
  const planId = parsePlanId(input.planId);
  if (!planId) return fail("invalid_plan");
  const priceId = priceIdForPlan(planId, deps.env);
  if (!priceId) return fail("not_configured");

  const user = await deps.getUser(input.userId);
  if (!user?.email) return fail("no_email");

  try {
    let customerId = user.paymentProcessorUserId;
    if (!customerId) {
      const customer = await deps.stripe.createCustomer({
        email: user.email,
        ...(user.name ? { name: user.name } : {}),
        userId: input.userId,
      });
      customerId = await deps.claimCustomerId(input.userId, customer.id);
    }
    const { successUrl, cancelUrl } = buildCheckoutUrls(deps.baseUrl);
    const session = await deps.stripe.createCheckoutSession({
      customerId,
      mode: stripeModeFor(planId),
      priceId,
      planId,
      userId: input.userId,
      successUrl,
      cancelUrl,
      automaticTax: deps.env.STRIPE_AUTOMATIC_TAX === "true",
    });
    if (!session.url) return fail("stripe_error");
    return { ok: true, url: session.url };
  } catch (error) {
    return handleError(error, deps);
  }
}

/** Create a Billing Portal session for the user's existing Stripe customer. */
export async function openPortalFlow(input: { userId: string }, deps: BillingDeps): Promise<BillingResult> {
  const user = await deps.getUser(input.userId);
  if (!user?.paymentProcessorUserId) return fail("no_customer");
  try {
    const session = await deps.stripe.createPortalSession({
      customerId: user.paymentProcessorUserId,
      returnUrl: `${deps.baseUrl}/account`,
    });
    return { ok: true, url: session.url };
  } catch (error) {
    return handleError(error, deps);
  }
}
