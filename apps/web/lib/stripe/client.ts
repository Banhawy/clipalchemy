/**
 * Lazy Stripe client. The secret key is read when `getStripe()` is called (a request), never at
 * import time, so `next build` and unit tests need no env.
 */
import Stripe from "stripe";

export class StripeNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StripeNotConfiguredError";
  }
}

let cached: { key: string; client: Stripe } | null = null;

export function getStripe(env: Record<string, string | undefined> = process.env): Stripe {
  const key = env.STRIPE_SECRET_KEY?.trim();
  if (!key) throw new StripeNotConfiguredError("STRIPE_SECRET_KEY is not set.");
  if (cached?.key !== key) cached = { key, client: new Stripe(key) };
  return cached.client;
}
