import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import {
  HANDLED_STRIPE_EVENT_TYPES,
  PLANS,
  StripeEventMappingError,
  applyStripeEvent,
  applyUserSubscriptionUpdate,
  type CheckoutSessionCompletedEvent,
  type InvoicePaidEvent,
  type PlanId,
  type StripeEventConfig,
  type StripeEventLike,
  type SubscriptionDb,
  type SubscriptionDeletedEvent,
  type SubscriptionUpdatedEvent,
  type UserSubscriptionUpdate,
} from "./stripe-events";
import { SUBSCRIPTION_STATUSES } from "./subscription";

// Compile-time only: the real Prisma client must satisfy the injectable interface.
export function _prismaSatisfiesSubscriptionDb(prisma: PrismaClient): SubscriptionDb {
  return prisma;
}

const config: StripeEventConfig = {
  priceIdToPlan: {
    price_hobby: "hobby",
    price_pro: "pro",
    price_credits10: "credits10",
  },
  now: new Date("2026-02-01T00:00:00Z"),
};

const CUS = "cus_123";
const PERIOD_START = 1_760_000_000; // unix seconds

// --- fixtures -------------------------------------------------------------

const checkoutCompleted = (
  over: Partial<CheckoutSessionCompletedEvent["data"]["object"]> = {},
  top: Partial<CheckoutSessionCompletedEvent> = {},
): CheckoutSessionCompletedEvent => ({
  type: "checkout.session.completed",
  id: "evt_checkout",
  data: {
    object: {
      id: "cs_1",
      customer: CUS,
      mode: "payment",
      payment_status: "paid",
      line_items: { data: [{ price: { id: "price_credits10" } }] },
      ...over,
    },
  },
  ...top,
});

const invoicePaid = (priceId = "price_pro", over: Partial<InvoicePaidEvent["data"]["object"]> = {}): InvoicePaidEvent => ({
  type: "invoice.paid",
  id: "evt_invoice",
  data: {
    object: {
      customer: CUS,
      period_start: PERIOD_START,
      lines: { data: [{ pricing: { price_details: { price: priceId } } }] },
      ...over,
    },
  },
});

const subUpdated = (
  over: Partial<SubscriptionUpdatedEvent["data"]["object"]> = {},
): SubscriptionUpdatedEvent => ({
  type: "customer.subscription.updated",
  id: "evt_sub_updated",
  data: {
    object: {
      customer: CUS,
      status: "active",
      cancel_at_period_end: false,
      items: { data: [{ price: { id: "price_hobby" } }] },
      ...over,
    },
  },
});

const subDeleted = (): SubscriptionDeletedEvent => ({
  type: "customer.subscription.deleted",
  id: "evt_sub_deleted",
  data: { object: { customer: CUS } },
});

// --- PLANS ----------------------------------------------------------------

describe("PLANS", () => {
  it("defines the old app's plans: hobby/pro subscriptions and the 10-credit pack", () => {
    expect(Object.keys(PLANS).sort()).toEqual(["credits10", "hobby", "pro"]);
    expect(PLANS.hobby.effect).toEqual({ kind: "subscription" });
    expect(PLANS.pro.effect).toEqual({ kind: "subscription" });
    expect(PLANS.credits10.effect).toEqual({ kind: "credits", amount: 10 });
  });
});

// --- applyStripeEvent -----------------------------------------------------

describe("applyStripeEvent: checkout.session.completed", () => {
  it("credits a paid one-time credits purchase and records datePaid", () => {
    expect(applyStripeEvent(checkoutCompleted(), config)).toEqual({
      customerId: CUS,
      creditsToAdd: 10,
      datePaid: config.now,
      eventId: "evt_checkout",
    });
  });

  it("uses the event's own timestamp for datePaid when present", () => {
    const update = applyStripeEvent(checkoutCompleted({}, { created: PERIOD_START }), config);
    expect(update?.datePaid).toEqual(new Date(PERIOD_START * 1000));
  });

  it("accepts an expanded customer object", () => {
    expect(applyStripeEvent(checkoutCompleted({ customer: { id: "cus_obj" } }), config)?.customerId).toBe("cus_obj");
  });

  it("ignores subscription-mode sessions (recorded via invoice.paid) and unpaid sessions", () => {
    expect(applyStripeEvent(checkoutCompleted({ mode: "subscription" }), config)).toBeNull();
    expect(applyStripeEvent(checkoutCompleted({ payment_status: "unpaid" }), config)).toBeNull();
    expect(applyStripeEvent(checkoutCompleted({ mode: "setup" }), config)).toBeNull();
  });

  it("throws when a paid one-time session has no line items or an unknown price", () => {
    expect(() => applyStripeEvent(checkoutCompleted({ line_items: undefined }), config)).toThrow(
      StripeEventMappingError,
    );
    expect(() =>
      applyStripeEvent(checkoutCompleted({ line_items: { data: [{ price: { id: "price_nope" } }] } }), config),
    ).toThrow(/no plan with Stripe price id price_nope/);
  });

  it("throws when a one-time payment is for a subscription plan", () => {
    expect(() =>
      applyStripeEvent(checkoutCompleted({ line_items: { data: [{ price: { id: "price_pro" } }] } }), config),
    ).toThrow(/non-credits plan/);
  });
});

describe("applyStripeEvent: invoice.paid", () => {
  it("activates the subscription with plan and datePaid from period_start", () => {
    expect(applyStripeEvent(invoicePaid("price_pro"), config)).toEqual({
      customerId: CUS,
      subscriptionStatus: "active",
      subscriptionPlan: "pro",
      datePaid: new Date(PERIOD_START * 1000),
      eventId: "evt_invoice",
    });
  });

  it("supports the legacy line-item `price.id` shape", () => {
    const e = invoicePaid("ignored", { lines: { data: [{ price: { id: "price_hobby" } }] } });
    expect(applyStripeEvent(e, config)).toMatchObject({ subscriptionPlan: "hobby" });
  });

  it("never adds credits for a subscription invoice", () => {
    expect(applyStripeEvent(invoicePaid(), config)).not.toHaveProperty("creditsToAdd");
  });

  it("rejects zero / multiple line items, unknown prices, and credits-pack prices", () => {
    expect(() => applyStripeEvent(invoicePaid("price_pro", { lines: { data: [] } }), config)).toThrow(
      /no line items/,
    );
    const two = { pricing: { price_details: { price: "price_pro" } } };
    expect(() => applyStripeEvent(invoicePaid("x", { lines: { data: [two, two] } }), config)).toThrow(
      /more than one/,
    );
    expect(() => applyStripeEvent(invoicePaid("price_unknown"), config)).toThrow(StripeEventMappingError);
    expect(() => applyStripeEvent(invoicePaid("price_credits10"), config)).toThrow(/not a subscription plan/);
  });

  it("rejects an event without a customer", () => {
    expect(() => applyStripeEvent(invoicePaid("price_pro", { customer: null }), config)).toThrow(/no customer/);
  });
});

describe("applyStripeEvent: customer.subscription.updated", () => {
  it("active -> active with plan", () => {
    expect(applyStripeEvent(subUpdated(), config)).toEqual({
      customerId: CUS,
      subscriptionPlan: "hobby",
      subscriptionStatus: "active",
      eventId: "evt_sub_updated",
    });
  });

  it("active + cancel_at_period_end -> cancel_at_period_end (still subscribed until deleted)", () => {
    expect(applyStripeEvent(subUpdated({ cancel_at_period_end: true }), config)).toMatchObject({
      subscriptionStatus: "cancel_at_period_end",
    });
  });

  it("past_due -> past_due", () => {
    expect(applyStripeEvent(subUpdated({ status: "past_due" }), config)).toMatchObject({
      subscriptionStatus: "past_due",
    });
  });

  it.each(["trialing", "unpaid", "incomplete", "canceled", "paused"])("ignores status %s", (status) => {
    expect(applyStripeEvent(subUpdated({ status }), config)).toBeNull();
  });

  it("maps the changed price to the new plan (upgrade)", () => {
    const e = subUpdated({ items: { data: [{ price: { id: "price_pro" } }] } });
    expect(applyStripeEvent(e, config)).toMatchObject({ subscriptionPlan: "pro" });
  });

  it("an ignored status does not need a resolvable price", () => {
    const e = subUpdated({ status: "trialing", items: { data: [] } });
    expect(applyStripeEvent(e, config)).toBeNull();
  });
});

describe("applyStripeEvent: customer.subscription.deleted", () => {
  it("marks the subscription deleted, touching nothing else", () => {
    expect(applyStripeEvent(subDeleted(), config)).toEqual({
      customerId: CUS,
      subscriptionStatus: "deleted",
      eventId: "evt_sub_deleted",
    });
  });
});

describe("applyStripeEvent: ignored events", () => {
  it.each([
    "invoice.payment_failed",
    "customer.created",
    "charge.succeeded",
    "payment_intent.succeeded",
    "checkout.session.async_payment_succeeded",
  ])("returns null for %s", (type) => {
    const e: StripeEventLike = { type, data: { object: {} } };
    expect(applyStripeEvent(e, config)).toBeNull();
  });

  it("only emits statuses from the shared SubscriptionStatus set", () => {
    const events: StripeEventLike[] = [
      invoicePaid(),
      subUpdated(),
      subUpdated({ cancel_at_period_end: true }),
      subUpdated({ status: "past_due" }),
      subDeleted(),
    ];
    for (const e of events) {
      const status = applyStripeEvent(e, config)?.subscriptionStatus;
      expect(SUBSCRIPTION_STATUSES).toContain(status);
    }
    expect(HANDLED_STRIPE_EVENT_TYPES).toHaveLength(4);
  });

  it("emitted plans are always known PlanIds", () => {
    const plan: PlanId | undefined = applyStripeEvent(invoicePaid("price_hobby"), config)?.subscriptionPlan;
    expect(plan && plan in PLANS).toBe(true);
  });
});

// --- applyUserSubscriptionUpdate ------------------------------------------

interface FakeUserRow {
  paymentProcessorUserId: string;
  credits: number;
  subscriptionStatus: string | null;
  subscriptionPlan: string | null;
  datePaid: Date | null;
}

function createFakeDb(rows: FakeUserRow[]): { db: SubscriptionDb; rows: Map<string, FakeUserRow> } {
  const byCustomer = new Map(rows.map((r) => [r.paymentProcessorUserId, { ...r }]));
  const db: SubscriptionDb = {
    user: {
      async update({ where, data }) {
        const row = byCustomer.get(where.paymentProcessorUserId);
        if (!row) throw Object.assign(new Error("Record to update not found."), { code: "P2025" });
        const { credits, ...rest } = data;
        Object.assign(row, rest);
        if (credits) row.credits += credits.increment;
        return row;
      },
    },
  };
  return { db, rows: byCustomer };
}

const userRow = (over: Partial<FakeUserRow> = {}): FakeUserRow => ({
  paymentProcessorUserId: CUS,
  credits: 3,
  subscriptionStatus: null,
  subscriptionPlan: null,
  datePaid: null,
  ...over,
});

describe("applyUserSubscriptionUpdate", () => {
  it("writes subscription fields", async () => {
    const f = createFakeDb([userRow()]);
    const update = applyStripeEvent(invoicePaid("price_pro"), config) as UserSubscriptionUpdate;
    expect(await applyUserSubscriptionUpdate(f.db, update)).toEqual({ outcome: "updated" });
    expect(f.rows.get(CUS)).toMatchObject({
      subscriptionStatus: "active",
      subscriptionPlan: "pro",
      datePaid: new Date(PERIOD_START * 1000),
      credits: 3, // untouched
    });
  });

  it("increments credits (does not overwrite) for a credits purchase", async () => {
    const f = createFakeDb([userRow({ credits: 2 })]);
    await applyUserSubscriptionUpdate(f.db, applyStripeEvent(checkoutCompleted(), config)!);
    expect(f.rows.get(CUS)?.credits).toBe(12);
  });

  it("leaves unspecified fields alone (deleted keeps plan and datePaid)", async () => {
    const paid = new Date("2026-01-01T00:00:00Z");
    const f = createFakeDb([userRow({ subscriptionStatus: "active", subscriptionPlan: "pro", datePaid: paid })]);
    await applyUserSubscriptionUpdate(f.db, applyStripeEvent(subDeleted(), config)!);
    expect(f.rows.get(CUS)).toMatchObject({ subscriptionStatus: "deleted", subscriptionPlan: "pro", datePaid: paid });
  });

  it("returns a result (does not throw) for an unknown customer", async () => {
    const f = createFakeDb([]);
    expect(await applyUserSubscriptionUpdate(f.db, { customerId: "cus_missing", creditsToAdd: 10 })).toEqual({
      outcome: "unknown_customer",
      customerId: "cus_missing",
    });
  });

  it("rethrows unexpected database errors", async () => {
    const db: SubscriptionDb = {
      user: {
        update: async () => {
          throw new Error("connection reset");
        },
      },
    };
    await expect(applyUserSubscriptionUpdate(db, { customerId: CUS })).rejects.toThrow("connection reset");
  });

  it("does not send a zero credit increment", async () => {
    let seen: unknown;
    const db: SubscriptionDb = {
      user: {
        update: async (args) => {
          seen = args.data;
          return {};
        },
      },
    };
    await applyUserSubscriptionUpdate(db, { customerId: CUS, creditsToAdd: 0, subscriptionStatus: "active" });
    expect(seen).toEqual({ subscriptionStatus: "active" });
  });
});
