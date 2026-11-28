/**
 * Subscription status values stored in `User.subscriptionStatus` (a free-form
 * string column). Ported verbatim from the old app's `SubscriptionStatus` enum
 * (`app/src/payment/plans.ts` on `archive/wasp`). Pure: no I/O.
 */
export const SUBSCRIPTION_STATUSES = ["active", "cancel_at_period_end", "past_due", "deleted"] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

/**
 * Statuses that grant unlimited Analyses (no credit gate, no charge).
 *
 * - `active`: paid and current.
 * - `cancel_at_period_end`: the user cancelled but has paid through the period, so
 *   they keep access until Stripe sends `customer.subscription.deleted`.
 *
 * `past_due` (payment failing) and `deleted` are deliberately NOT subscribed — this
 * matches the old `isUserSubscribed` (active || cancel_at_period_end).
 */
export const SUBSCRIBED_STATUSES: readonly SubscriptionStatus[] = ["active", "cancel_at_period_end"];

/** True when the user's subscription currently grants unlimited Analyses. */
export function isSubscribed(user: { subscriptionStatus: string | null }): boolean {
  const status = user.subscriptionStatus;
  return status !== null && (SUBSCRIBED_STATUSES as readonly string[]).includes(status);
}
