/**
 * Stripe revenue provider for the daily-stats job.
 *
 * Revenue for a UTC day = sum of captured, paid charges created that day, minus refunds,
 * in a single currency (default USD). Charges cover subscriptions AND one-off credit packs.
 * The Stripe client is created lazily and the key is read from `STRIPE_SECRET_KEY`, so
 * importing this module never needs env or the network.
 */
import type Stripe from "stripe";
import { addUtcDays, startOfUtcDay } from "@clipalchemy/db";

/** The subset of `Stripe.Charge` we read. */
export interface ChargeLike {
  paid: boolean;
  status: string;
  amount_captured: number;
  amount_refunded: number;
  currency: string;
}

/** Net revenue in cents: paid + succeeded charges in `currency`, less refunds; never negative. */
export function sumChargesCents(charges: readonly ChargeLike[], currency = "usd"): number {
  const wanted = currency.toLowerCase();
  let total = 0;
  for (const charge of charges) {
    if (!charge.paid || charge.status !== "succeeded") continue;
    if (charge.currency.toLowerCase() !== wanted) continue;
    total += Math.max(0, charge.amount_captured - charge.amount_refunded);
  }
  return total;
}

/** Stripe `created` filter for one UTC day: `[start, start + 24h)` in unix seconds. */
export function dayRangeUnix(date: Date): { gte: number; lt: number } {
  const start = startOfUtcDay(date);
  return {
    gte: Math.floor(start.getTime() / 1000),
    lt: Math.floor(addUtcDays(start, 1).getTime() / 1000),
  };
}

export type ChargeLister = (range: { gte: number; lt: number }) => Promise<ChargeLike[]>;

/** Builds the provider function around an injectable charge lister (tests pass a fake). */
export function createRevenueProvider(
  listCharges: ChargeLister,
  currency = "usd",
): (date: Date) => Promise<number> {
  return async (date) => sumChargesCents(await listCharges(dayRangeUnix(date)), currency);
}

/** Hard cap so a runaway account can never loop the cron forever (100 charges per page). */
const MAX_CHARGES_PER_DAY = 10_000;

let cachedClient: { key: string; client: Stripe } | null = null;

async function getStripe(key: string): Promise<Stripe> {
  if (cachedClient?.key === key) return cachedClient.client;
  const { default: StripeCtor } = await import("stripe");
  const client = new StripeCtor(key);
  cachedClient = { key, client };
  return client;
}

/** Returns the provider, or `undefined` when `STRIPE_SECRET_KEY` is not set. */
export function stripeRevenueProvider(
  env: Record<string, string | undefined> = process.env,
): ((date: Date) => Promise<number>) | undefined {
  const key = env.STRIPE_SECRET_KEY?.trim();
  if (!key) return undefined;
  const currency = env.STRIPE_REVENUE_CURRENCY?.trim() || "usd";
  return createRevenueProvider(async (range) => {
    const stripe = await getStripe(key);
    const charges: ChargeLike[] = [];
    for await (const charge of stripe.charges.list({ created: range, limit: 100 })) {
      charges.push(charge);
      if (charges.length >= MAX_CHARGES_PER_DAY) break;
    }
    return charges;
  }, currency);
}
