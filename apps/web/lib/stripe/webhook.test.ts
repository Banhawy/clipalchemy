import { describe, expect, it, vi } from "vitest";
import type { StripeEventDb, StripeEventLike, StripeEventTx } from "@clipalchemy/db";
import { handleStripeWebhook, type WebhookDeps } from "./webhook";

const priceIdToPlan = { price_hobby: "hobby", price_pro: "pro", price_credits: "credits10" } as const;

interface FakeUser {
  paymentProcessorUserId: string;
  credits: number;
  subscriptionStatus?: string;
  subscriptionPlan?: string;
}

function createFakeDb(users: FakeUser[], opts: { failUserUpdate?: boolean } = {}) {
  const state = { users: users.map((u) => ({ ...u })), events: new Map<string, string>() };
  const tx: StripeEventTx = {
    processedStripeEvent: {
      async createMany({ data }) {
        let count = 0;
        for (const row of data) {
          if (!state.events.has(row.id)) {
            state.events.set(row.id, row.type);
            count++;
          }
        }
        return { count };
      },
    },
    user: {
      async update({ where, data }) {
        if (opts.failUserUpdate) throw new Error("connection reset");
        const user = state.users.find((u) => u.paymentProcessorUserId === where.paymentProcessorUserId);
        if (!user) throw Object.assign(new Error("not found"), { code: "P2025" });
        if (data.subscriptionStatus !== undefined) user.subscriptionStatus = data.subscriptionStatus;
        if (data.subscriptionPlan !== undefined) user.subscriptionPlan = data.subscriptionPlan;
        if (data.credits) user.credits += data.credits.increment;
        return user;
      },
    },
  };
  const db: StripeEventDb = {
    async $transaction(fn) {
      const snapshot = { users: state.users.map((u) => ({ ...u })), events: new Map(state.events) };
      try {
        return await fn(tx);
      } catch (err) {
        state.users = snapshot.users;
        state.events = snapshot.events;
        throw err;
      }
    },
  };
  return { db, state };
}

const SIGNED = "t=1,v1=ok";

function setup(opts: { users?: FakeUser[]; failUserUpdate?: boolean; secret?: string | undefined } = {}) {
  const fake = createFakeDb(opts.users ?? [{ paymentProcessorUserId: "cus_1", credits: 3 }], opts);
  const fetchCheckoutLineItems = vi.fn(async () => ({ data: [{ price: { id: "price_credits" } }] }));
  const log = vi.fn();
  const deps: WebhookDeps = {
    webhookSecret: "secret" in opts ? opts.secret : "whsec_test",
    // Fake verifier: a body is "validly signed" iff the signature header is SIGNED.
    constructEvent: (body, signature) => {
      if (signature !== SIGNED) throw new Error("No signatures found matching the expected signature");
      return JSON.parse(body) as StripeEventLike;
    },
    fetchCheckoutLineItems,
    priceIdToPlan,
    db: fake.db,
    log,
  };
  const send = (event: unknown, signature: string | null = SIGNED) =>
    handleStripeWebhook({ rawBody: JSON.stringify(event), signature }, deps);
  return { ...fake, deps, send, fetchCheckoutLineItems, log };
}

const checkoutPaid = (id = "evt_co") => ({
  id,
  type: "checkout.session.completed",
  created: 1_700_000_000,
  data: { object: { id: "cs_1", customer: "cus_1", mode: "payment", payment_status: "paid" } },
});
const invoicePaid = (id = "evt_inv") => ({
  id,
  type: "invoice.paid",
  created: 1_700_000_000,
  data: {
    object: {
      customer: "cus_1",
      period_start: 1_700_000_000,
      lines: { data: [{ price: { id: "price_pro" } }] },
    },
  },
});
const subUpdated = (id = "evt_su", over: Record<string, unknown> = {}) => ({
  id,
  type: "customer.subscription.updated",
  data: {
    object: {
      customer: "cus_1",
      status: "active",
      cancel_at_period_end: true,
      items: { data: [{ price: { id: "price_pro" } }] },
      ...over,
    },
  },
});
const subDeleted = (id = "evt_sd") => ({
  id,
  type: "customer.subscription.deleted",
  data: { object: { customer: "cus_1" } },
});

describe("handleStripeWebhook: guards", () => {
  it("500s when the webhook secret is unset and processes nothing", async () => {
    const t = setup({ secret: undefined });
    const res = await t.send(checkoutPaid());
    expect(res.status).toBe(500);
    expect(res.body.error).toMatch(/secret/i);
    expect(t.state.events.size).toBe(0);
    expect(t.state.users[0]!.credits).toBe(3);
  });

  it("400s on a missing signature header", async () => {
    const t = setup();
    expect((await t.send(checkoutPaid(), null)).status).toBe(400);
    expect(t.state.users[0]!.credits).toBe(3);
  });

  it("400s on a bad signature and does not touch the DB", async () => {
    const t = setup();
    const res = await t.send(checkoutPaid(), "t=1,v1=forged");
    expect(res.status).toBe(400);
    expect(t.fetchCheckoutLineItems).not.toHaveBeenCalled();
    expect(t.state.events.size).toBe(0);
    expect(t.state.users[0]!.credits).toBe(3);
  });

  it("passes the raw body to the verifier untouched", async () => {
    const t = setup();
    const spy = vi.spyOn(t.deps, "constructEvent");
    const rawBody = `{"id": "evt_x",   "type":"ping","data":{"object":{}}}`;
    await handleStripeWebhook({ rawBody, signature: SIGNED }, t.deps);
    expect(spy).toHaveBeenCalledWith(rawBody, SIGNED, "whsec_test");
  });

  it("200-ignores unhandled event types without recording them", async () => {
    const t = setup();
    const res = await t.send({ id: "evt_x", type: "charge.refunded", data: { object: {} } });
    expect(res).toEqual({ status: 200, body: { received: true, ignored: true } });
    expect(t.state.events.size).toBe(0);
  });
});

describe("handleStripeWebhook: handled events", () => {
  it("checkout.session.completed (one-time) fetches line items and adds credits", async () => {
    const t = setup();
    const res = await t.send(checkoutPaid());
    expect(res).toEqual({ status: 200, body: { received: true } });
    expect(t.fetchCheckoutLineItems).toHaveBeenCalledWith("cs_1");
    expect(t.state.users[0]!.credits).toBe(13);
    expect(t.state.events.get("evt_co")).toBe("checkout.session.completed");
  });

  it("checkout.session.completed for a subscription is ignored and fetches nothing", async () => {
    const t = setup();
    const event = checkoutPaid();
    event.data.object.mode = "subscription";
    const res = await t.send(event);
    expect(res.body.ignored).toBe(true);
    expect(t.fetchCheckoutLineItems).not.toHaveBeenCalled();
    expect(t.state.users[0]!.credits).toBe(3);
  });

  it("invoice.paid activates the subscription", async () => {
    const t = setup();
    expect((await t.send(invoicePaid())).status).toBe(200);
    expect(t.state.users[0]).toMatchObject({ subscriptionStatus: "active", subscriptionPlan: "pro" });
  });

  it("customer.subscription.updated flags cancel_at_period_end", async () => {
    const t = setup();
    await t.send(subUpdated());
    expect(t.state.users[0]).toMatchObject({ subscriptionStatus: "cancel_at_period_end", subscriptionPlan: "pro" });
  });

  it("customer.subscription.updated with an ignorable status (trialing) is a no-op", async () => {
    const t = setup();
    const res = await t.send(subUpdated("evt_t", { status: "trialing" }));
    expect(res.body.ignored).toBe(true);
    expect(t.state.events.size).toBe(0);
  });

  it("customer.subscription.deleted marks the subscription deleted", async () => {
    const t = setup({ users: [{ paymentProcessorUserId: "cus_1", credits: 3, subscriptionStatus: "active" }] });
    await t.send(subDeleted());
    expect(t.state.users[0]!.subscriptionStatus).toBe("deleted");
  });
});

describe("handleStripeWebhook: failure modes", () => {
  it("unknown customer → 200 (no Stripe retry storm), logged, nothing recorded", async () => {
    const t = setup({ users: [] });
    const res = await t.send(invoicePaid());
    expect(res.status).toBe(200);
    expect(t.log).toHaveBeenCalledWith("warn", expect.stringContaining("cus_1"));
    expect(t.state.events.size).toBe(0);
  });

  it("transient DB failure → 500 and the event is NOT recorded, so the retry applies", async () => {
    const failing = setup({ failUserUpdate: true });
    expect((await failing.send(checkoutPaid())).status).toBe(500);
    expect(failing.state.events.size).toBe(0);
    expect(failing.state.users[0]!.credits).toBe(3);

    // Same user, healthy DB on the retry → credited once.
    const healthy = setup();
    expect((await healthy.send(checkoutPaid())).status).toBe(200);
    expect(healthy.state.users[0]!.credits).toBe(13);
  });

  it("line-item fetch failure → 500 (retryable)", async () => {
    const t = setup();
    t.fetchCheckoutLineItems.mockRejectedValueOnce(new Error("stripe down"));
    expect((await t.send(checkoutPaid())).status).toBe(500);
    expect(t.state.users[0]!.credits).toBe(3);
  });

  it("an unmapped price id → 422 and nothing is written", async () => {
    const t = setup();
    const event = invoicePaid();
    event.data.object.lines.data[0]!.price.id = "price_unknown";
    const res = await t.send(event);
    expect(res.status).toBe(422);
    expect(t.state.events.size).toBe(0);
  });

  it("an event without an id → 400", async () => {
    const t = setup();
    const noId: Record<string, unknown> = { ...invoicePaid() };
    delete noId.id;
    expect((await t.send(noId)).status).toBe(400);
  });
});

describe("handleStripeWebhook: idempotency", () => {
  it("DUPLICATE delivery of a credit purchase credits exactly once", async () => {
    const t = setup();
    expect(await t.send(checkoutPaid())).toEqual({ status: 200, body: { received: true } });
    expect(await t.send(checkoutPaid())).toEqual({ status: 200, body: { received: true, duplicate: true } });
    expect(await t.send(checkoutPaid())).toEqual({ status: 200, body: { received: true, duplicate: true } });
    expect(t.state.users[0]!.credits).toBe(13);
  });

  it("two different purchases both credit", async () => {
    const t = setup();
    await t.send(checkoutPaid("evt_a"));
    await t.send(checkoutPaid("evt_b"));
    expect(t.state.users[0]!.credits).toBe(23);
  });

  it("concurrent redeliveries credit once", async () => {
    const t = setup();
    // The in-memory insert is synchronous after its first await, so the second sees the first's row.
    const results = await Promise.all([t.send(checkoutPaid()), t.send(checkoutPaid())]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(t.state.users[0]!.credits).toBe(13);
  });
});
