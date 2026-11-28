/**
 * Stripe webhook event → User update mapping (Slice 13, #41).
 *
 * `applyStripeEvent` is pure; `applyUserSubscriptionUpdate` is the DB layer behind an
 * injectable client. Ported from the old `app/src/payment/stripe/webhook.ts` (archive/wasp).
 *
 * No `stripe` dependency: `StripeEventLike` is a structural subset of the fields we read.
 * The real `Stripe.Event` is intended to be assignable to it (every field below mirrors a
 * Stripe API field; unhandled event types fall into `UnhandledStripeEvent`). Verify with a
 * compile-time assignment when the web app wires the webhook route.
 */
import type { SubscriptionStatus } from "./subscription";

// ---------------------------------------------------------------------------
// Plans
// ---------------------------------------------------------------------------

export type PlanEffect = { kind: "subscription" } | { kind: "credits"; amount: number };

/**
 * The single source of truth for plan ids and what each one does. Stripe price ids are NOT
 * here — they are env-driven and supplied by the caller as `priceIdToPlan`.
 * Mirrors the old `PaymentPlanId` / `paymentPlans` (hobby, pro, credits10).
 */
export const PLANS = {
  hobby: { name: "Hobby", effect: { kind: "subscription" } },
  pro: { name: "Pro", effect: { kind: "subscription" } },
  credits10: { name: "10 Credits", effect: { kind: "credits", amount: 10 } },
} as const satisfies Record<string, { name: string; effect: PlanEffect }>;

export type PlanId = keyof typeof PLANS;

export function isPlanId(value: string): value is PlanId {
  return Object.prototype.hasOwnProperty.call(PLANS, value);
}

/** Caller-supplied config (built from env at the webhook route). */
export interface StripeEventConfig {
  /** Stripe price id → plan id, e.g. `{ [env.PAYMENTS_PRO_SUBSCRIPTION_PLAN_ID]: "pro" }`. */
  priceIdToPlan: Readonly<Record<string, PlanId>>;
  /** Fallback for `datePaid` when the event carries no timestamp. Defaults to `new Date()`. */
  now?: Date;
}

// ---------------------------------------------------------------------------
// Structural event types
// ---------------------------------------------------------------------------

/** `customer` is a string id unless the caller expanded it. */
export type StripeCustomerRef = string | { id: string } | null;

export interface StripeLineItemLike {
  /** `LineItem` / `SubscriptionItem` shape. */
  price?: { id: string } | null;
  /** Newer `InvoiceLineItem` shape. */
  pricing?: { price_details?: { price?: string | null } | null } | null;
}

export interface StripeListLike {
  data: StripeLineItemLike[];
}

export interface CheckoutSessionCompletedEvent {
  type: "checkout.session.completed";
  /** Unix seconds. */
  created?: number;
  id?: string;
  data: {
    object: {
      id: string;
      customer: StripeCustomerRef;
      mode: "payment" | "subscription" | "setup";
      payment_status: "paid" | "unpaid" | "no_payment_required";
      /**
       * Only present if the caller retrieved the session with `expand: ["line_items"]`.
       * Required to credit a one-time payment (the raw webhook payload omits it).
       */
      line_items?: StripeListLike | null;
    };
  };
}

export interface InvoicePaidEvent {
  type: "invoice.paid";
  created?: number;
  id?: string;
  data: {
    object: {
      customer: StripeCustomerRef;
      /** Unix seconds. */
      period_start: number;
      lines: StripeListLike;
    };
  };
}

export interface SubscriptionUpdatedEvent {
  type: "customer.subscription.updated";
  created?: number;
  id?: string;
  data: {
    object: {
      customer: StripeCustomerRef;
      status: string;
      cancel_at_period_end: boolean;
      items: StripeListLike;
    };
  };
}

export interface SubscriptionDeletedEvent {
  type: "customer.subscription.deleted";
  created?: number;
  id?: string;
  data: { object: { customer: StripeCustomerRef } };
}

export type HandledStripeEvent =
  | CheckoutSessionCompletedEvent
  | InvoicePaidEvent
  | SubscriptionUpdatedEvent
  | SubscriptionDeletedEvent;

/** Any other Stripe event: accepted by the signature, ignored by the mapping. */
export interface UnhandledStripeEvent {
  type: string;
  created?: number;
  id?: string;
  data: { object: unknown };
}

export type StripeEventLike = HandledStripeEvent | UnhandledStripeEvent;

/** The event types `applyStripeEvent` can produce an update for. */
export const HANDLED_STRIPE_EVENT_TYPES = [
  "checkout.session.completed",
  "invoice.paid",
  "customer.subscription.updated",
  "customer.subscription.deleted",
] as const satisfies readonly HandledStripeEvent["type"][];

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

/** What to write on the User identified by `customerId` (= `User.paymentProcessorUserId`). */
export interface UserSubscriptionUpdate {
  customerId: string;
  subscriptionStatus?: SubscriptionStatus;
  subscriptionPlan?: PlanId;
  datePaid?: Date;
  /** Atomically incremented onto `User.credits`. */
  creditsToAdd?: number;
  /** Stripe event id, if present — lets the route de-duplicate redeliveries (see notes). */
  eventId?: string;
}

/**
 * A handled event whose payload we cannot interpret (unknown price id, no/multiple line items,
 * missing customer, plan/effect mismatch). The route should answer 4xx and alert; retrying
 * will not help.
 */
export class StripeEventMappingError extends Error {
  readonly eventType: string;
  constructor(eventType: string, message: string) {
    super(`${eventType}: ${message}`);
    this.name = "StripeEventMappingError";
    this.eventType = eventType;
  }
}

// ---------------------------------------------------------------------------
// applyStripeEvent
// ---------------------------------------------------------------------------

function customerIdOf(eventType: string, customer: StripeCustomerRef): string {
  const id = typeof customer === "string" ? customer : customer?.id;
  if (!id) throw new StripeEventMappingError(eventType, "event has no customer");
  return id;
}

/** Old behaviour: exactly one line item, else reject. */
function priceIdOf(eventType: string, list: StripeListLike | null | undefined): string {
  if (!list || list.data.length === 0) {
    throw new StripeEventMappingError(eventType, "no line items in event object");
  }
  if (list.data.length > 1) {
    throw new StripeEventMappingError(eventType, "more than one line item in event object");
  }
  const item = list.data[0]!;
  const priceId = item.price?.id ?? item.pricing?.price_details?.price;
  if (!priceId) throw new StripeEventMappingError(eventType, "unable to extract price id from line item");
  return priceId;
}

function planOf(eventType: string, priceId: string, config: StripeEventConfig): PlanId {
  const planId = Object.prototype.hasOwnProperty.call(config.priceIdToPlan, priceId)
    ? config.priceIdToPlan[priceId]
    : undefined;
  if (!planId || !isPlanId(planId)) {
    throw new StripeEventMappingError(eventType, `no plan with Stripe price id ${priceId}`);
  }
  return planId;
}

function subscriptionPlanOf(eventType: string, priceId: string, config: StripeEventConfig): PlanId {
  const planId = planOf(eventType, priceId, config);
  if (PLANS[planId].effect.kind !== "subscription") {
    throw new StripeEventMappingError(eventType, `plan "${planId}" is not a subscription plan`);
  }
  return planId;
}

function withEventId<T extends UserSubscriptionUpdate>(update: T, event: { id?: string }): T {
  return event.id ? { ...update, eventId: event.id } : update;
}

function dateFromUnix(seconds: number | undefined): Date | undefined {
  return typeof seconds === "number" ? new Date(seconds * 1000) : undefined;
}

/**
 * Map a Stripe webhook event to the User update it implies, or `null` when the event is
 * ignored (unhandled type, or a handled type with nothing to record, e.g. a `trialing`
 * subscription update, a subscription-mode checkout session, or an unpaid session).
 *
 * @throws StripeEventMappingError when a handled event is malformed / maps to no known plan.
 */
export function applyStripeEvent(
  event: StripeEventLike,
  config: StripeEventConfig,
): UserSubscriptionUpdate | null {
  switch (event.type) {
    case "checkout.session.completed": {
      const e = event as CheckoutSessionCompletedEvent;
      const session = e.data.object;
      // Subscriptions are recorded from `invoice.paid`; Stripe sends no invoice for one-time payments.
      if (!(session.mode === "payment" && session.payment_status === "paid")) return null;
      const priceId = priceIdOf(e.type, session.line_items);
      const planId = planOf(e.type, priceId, config);
      const effect: PlanEffect = PLANS[planId].effect;
      if (effect.kind !== "credits") {
        throw new StripeEventMappingError(e.type, `one-time payment for non-credits plan "${planId}"`);
      }
      return withEventId(
        {
          customerId: customerIdOf(e.type, session.customer),
          creditsToAdd: effect.amount,
          datePaid: dateFromUnix(e.created) ?? config.now ?? new Date(),
        },
        e,
      );
    }

    case "invoice.paid": {
      const e = event as InvoicePaidEvent;
      const invoice = e.data.object;
      const priceId = priceIdOf(e.type, invoice.lines);
      return withEventId(
        {
          customerId: customerIdOf(e.type, invoice.customer),
          datePaid: new Date(invoice.period_start * 1000),
          subscriptionPlan: subscriptionPlanOf(e.type, priceId, config),
          subscriptionStatus: "active",
        },
        e,
      );
    }

    case "customer.subscription.updated": {
      const e = event as SubscriptionUpdatedEvent;
      const sub = e.data.object;
      // Statuses other than active / past_due (trialing, unpaid, incomplete, ...) are ignored, as before.
      let status: SubscriptionStatus | undefined;
      if (sub.status === "active") status = sub.cancel_at_period_end ? "cancel_at_period_end" : "active";
      else if (sub.status === "past_due") status = "past_due";
      if (!status) return null;
      const priceId = priceIdOf(e.type, sub.items);
      return withEventId(
        {
          customerId: customerIdOf(e.type, sub.customer),
          subscriptionPlan: subscriptionPlanOf(e.type, priceId, config),
          subscriptionStatus: status,
        },
        e,
      );
    }

    case "customer.subscription.deleted": {
      const e = event as SubscriptionDeletedEvent;
      return withEventId(
        { customerId: customerIdOf(e.type, e.data.object.customer), subscriptionStatus: "deleted" },
        e,
      );
    }

    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// DB layer
// ---------------------------------------------------------------------------

export interface SubscriptionUserTable {
  update(args: {
    where: { paymentProcessorUserId: string };
    data: {
      subscriptionStatus?: string;
      subscriptionPlan?: string;
      datePaid?: Date;
      credits?: { increment: number };
    };
  }): Promise<unknown>;
}

/**
 * Minimal client. `update` by the unique `paymentProcessorUserId` is a single atomic statement
 * (so `credits: { increment }` is race-free); Prisma throws `P2025` for an unknown customer,
 * which we translate into a result rather than letting it propagate.
 */
export interface SubscriptionDb {
  user: SubscriptionUserTable;
}

export type ApplyUserSubscriptionUpdateResult =
  | { outcome: "updated" }
  | { outcome: "unknown_customer"; customerId: string };

function isRecordNotFound(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === "P2025";
}

export async function applyUserSubscriptionUpdate(
  db: SubscriptionDb,
  update: UserSubscriptionUpdate,
): Promise<ApplyUserSubscriptionUpdateResult> {
  const { customerId, subscriptionStatus, subscriptionPlan, datePaid, creditsToAdd } = update;
  try {
    await db.user.update({
      where: { paymentProcessorUserId: customerId },
      data: {
        ...(subscriptionStatus !== undefined && { subscriptionStatus }),
        ...(subscriptionPlan !== undefined && { subscriptionPlan }),
        ...(datePaid !== undefined && { datePaid }),
        ...(creditsToAdd !== undefined && creditsToAdd !== 0 && { credits: { increment: creditsToAdd } }),
      },
    });
    return { outcome: "updated" };
  } catch (err) {
    if (isRecordNotFound(err)) return { outcome: "unknown_customer", customerId };
    throw err;
  }
}
