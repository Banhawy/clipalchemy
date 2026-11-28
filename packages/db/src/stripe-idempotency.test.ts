import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import {
  applyStripeUpdateOnce,
  recordStripeEventOnce,
  type StripeEventDb,
  type StripeEventLogDb,
  type StripeEventTx,
} from "./stripe-idempotency";
import type { UserSubscriptionUpdate } from "./stripe-events";

// Compile-time only: the real Prisma client must satisfy the injectable interfaces.
export function _prismaSatisfiesStripeEventDb(prisma: PrismaClient): StripeEventDb {
  return prisma;
}
export function _prismaSatisfiesStripeEventLogDb(prisma: PrismaClient): StripeEventLogDb {
  return prisma;
}

interface FakeUser {
  paymentProcessorUserId: string;
  credits: number;
  subscriptionStatus?: string;
}

/** In-memory db with all-or-nothing transactions (snapshot + restore on throw). */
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
        if (data.credits) user.credits += data.credits.increment;
        return user;
      },
    },
  };
  const db: StripeEventDb = {
    async $transaction(fn) {
      const snapshot = {
        users: state.users.map((u) => ({ ...u })),
        events: new Map(state.events),
      };
      try {
        return await fn(tx);
      } catch (err) {
        state.users = snapshot.users;
        state.events = snapshot.events;
        throw err;
      }
    },
  };
  return { db, state, tx };
}

const creditsUpdate: UserSubscriptionUpdate = { customerId: "cus_1", creditsToAdd: 10, eventId: "evt_1" };
const ev = { eventId: "evt_1", eventType: "checkout.session.completed" };

describe("recordStripeEventOnce", () => {
  it("is true the first time and false for a duplicate", async () => {
    const { tx } = createFakeDb([]);
    expect(await recordStripeEventOnce(tx, "evt_a", "invoice.paid")).toBe(true);
    expect(await recordStripeEventOnce(tx, "evt_a", "invoice.paid")).toBe(false);
    expect(await recordStripeEventOnce(tx, "evt_b", "invoice.paid")).toBe(true);
  });
});

describe("applyStripeUpdateOnce", () => {
  it("applies a new event", async () => {
    const { db, state } = createFakeDb([{ paymentProcessorUserId: "cus_1", credits: 3 }]);
    expect(await applyStripeUpdateOnce(db, ev, creditsUpdate)).toEqual({ outcome: "updated" });
    expect(state.users[0]!.credits).toBe(13);
    expect(state.events.get("evt_1")).toBe("checkout.session.completed");
  });

  it("credits exactly once when the same event is delivered twice", async () => {
    const { db, state } = createFakeDb([{ paymentProcessorUserId: "cus_1", credits: 3 }]);
    expect(await applyStripeUpdateOnce(db, ev, creditsUpdate)).toEqual({ outcome: "updated" });
    expect(await applyStripeUpdateOnce(db, ev, creditsUpdate)).toEqual({ outcome: "duplicate" });
    expect(await applyStripeUpdateOnce(db, ev, creditsUpdate)).toEqual({ outcome: "duplicate" });
    expect(state.users[0]!.credits).toBe(13);
  });

  it("applies distinct events independently", async () => {
    const { db, state } = createFakeDb([{ paymentProcessorUserId: "cus_1", credits: 0 }]);
    await applyStripeUpdateOnce(db, ev, creditsUpdate);
    await applyStripeUpdateOnce(db, { ...ev, eventId: "evt_2" }, { ...creditsUpdate, eventId: "evt_2" });
    expect(state.users[0]!.credits).toBe(20);
  });

  it("rolls the event record back for an unknown customer", async () => {
    const { db, state } = createFakeDb([]);
    expect(await applyStripeUpdateOnce(db, ev, creditsUpdate)).toEqual({
      outcome: "unknown_customer",
      customerId: "cus_1",
    });
    expect(state.events.size).toBe(0);
  });

  it("propagates a DB failure and leaves no event record (so the retry applies)", async () => {
    const failing = createFakeDb([{ paymentProcessorUserId: "cus_1", credits: 3 }], { failUserUpdate: true });
    await expect(applyStripeUpdateOnce(failing.db, ev, creditsUpdate)).rejects.toThrow("connection reset");
    expect(failing.state.events.size).toBe(0);
    expect(failing.state.users[0]!.credits).toBe(3);
  });
});
