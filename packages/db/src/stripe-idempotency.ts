/**
 * Stripe webhook idempotency (Slice 13, #41).
 *
 * Stripe delivers events at-least-once, and `creditsToAdd` is an increment, so applying the same
 * event twice would credit twice. Every applied event id is recorded in `ProcessedStripeEvent`
 * (primary key = Stripe event id); recording and applying happen in ONE transaction so a failure
 * in either leaves no trace and the delivery can be retried.
 */
import {
  applyUserSubscriptionUpdate,
  type SubscriptionUserTable,
  type UserSubscriptionUpdate,
} from "./stripe-events";

export interface ProcessedStripeEventTable {
  /** `skipDuplicates` turns a primary-key conflict into `{ count: 0 }` (INSERT .. ON CONFLICT DO NOTHING). */
  createMany(args: {
    data: { id: string; type: string }[];
    skipDuplicates: true;
  }): Promise<{ count: number }>;
}

export interface StripeEventLogDb {
  processedStripeEvent: ProcessedStripeEventTable;
}

/**
 * Record `eventId`; resolves `true` the first time and `false` for a duplicate. Safe under
 * concurrent deliveries: the database's unique key arbitrates, exactly one caller sees `true`.
 */
export async function recordStripeEventOnce(
  db: StripeEventLogDb,
  eventId: string,
  type: string,
): Promise<boolean> {
  const { count } = await db.processedStripeEvent.createMany({
    data: [{ id: eventId, type }],
    skipDuplicates: true,
  });
  return count > 0;
}

/** The delegates available inside the transaction. */
export interface StripeEventTx extends StripeEventLogDb {
  user: SubscriptionUserTable;
}

/** Transaction boundary: the real Prisma client satisfies this structurally. */
export interface StripeEventDb {
  $transaction<T>(fn: (tx: StripeEventTx) => Promise<T>): Promise<T>;
}

export type ProcessStripeEventResult =
  | { outcome: "updated" }
  | { outcome: "duplicate" }
  | { outcome: "unknown_customer"; customerId: string };

/** Thrown inside the transaction to roll the event record back; never escapes. */
class UnknownCustomerRollback extends Error {
  constructor(readonly customerId: string) {
    super(`unknown Stripe customer ${customerId}`);
  }
}

/**
 * Apply `update` for the Stripe event `{ eventId, eventType }` at most once.
 *
 * - duplicate event id → nothing is written (`duplicate`);
 * - unknown customer → the event record is rolled back too (`unknown_customer`), so a later
 *   redelivery (e.g. after the customer is linked) can still be applied;
 * - any other error propagates and rolls the whole transaction back (Stripe will retry).
 */
export async function applyStripeUpdateOnce(
  db: StripeEventDb,
  event: { eventId: string; eventType: string },
  update: UserSubscriptionUpdate,
): Promise<ProcessStripeEventResult> {
  try {
    return await db.$transaction(async (tx): Promise<ProcessStripeEventResult> => {
      const first = await recordStripeEventOnce(tx, event.eventId, event.eventType);
      if (!first) return { outcome: "duplicate" };
      const result = await applyUserSubscriptionUpdate(tx, update);
      if (result.outcome === "unknown_customer") throw new UnknownCustomerRollback(result.customerId);
      return { outcome: "updated" };
    });
  } catch (err) {
    if (err instanceof UnknownCustomerRollback) {
      return { outcome: "unknown_customer", customerId: err.customerId };
    }
    throw err;
  }
}
