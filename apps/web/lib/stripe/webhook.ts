/**
 * Framework-free Stripe webhook handler. `app/api/stripe/webhook/route.ts` is a thin adapter.
 *
 * Status codes (Stripe retries every non-2xx for ~3 days, so each is deliberate):
 *  - 500  secret not configured (never process unsigned events) / transient failure (DB, Stripe fetch)
 *  - 400  missing or invalid signature, or an event without an id
 *  - 422  signed event we cannot interpret (e.g. price id not mapped to a plan): retry after a config fix
 *  - 200  handled, ignored type, duplicate delivery, or unknown customer (retrying cannot help)
 */
import {
  HANDLED_STRIPE_EVENT_TYPES,
  StripeEventMappingError,
  applyStripeEvent,
  applyStripeUpdateOnce,
  type CheckoutSessionCompletedEvent,
  type PlanId,
  type StripeEventDb,
  type StripeEventLike,
  type StripeListLike,
} from "@clipalchemy/db";

export interface WebhookRequest {
  /** The exact bytes Stripe signed (`await req.text()`); never a re-serialised body. */
  rawBody: string;
  /** The `stripe-signature` header. */
  signature: string | null;
}

export interface WebhookDeps {
  webhookSecret: string | undefined;
  /** Verifies the signature and parses the event; throws if invalid (`stripe.webhooks.constructEvent`). */
  constructEvent(rawBody: string, signature: string, secret: string): StripeEventLike;
  /** Line items of a Checkout Session (the webhook payload omits them). */
  fetchCheckoutLineItems(sessionId: string): Promise<StripeListLike>;
  priceIdToPlan: Readonly<Record<string, PlanId>>;
  db: StripeEventDb;
  log?: (level: "info" | "warn" | "error", message: string) => void;
}

export interface WebhookResponse {
  status: 200 | 400 | 422 | 500;
  body: { received?: true; ignored?: true; duplicate?: true; error?: string };
}

const HANDLED = new Set<string>(HANDLED_STRIPE_EVENT_TYPES);

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export async function handleStripeWebhook(
  { rawBody, signature }: WebhookRequest,
  deps: WebhookDeps,
): Promise<WebhookResponse> {
  const log = deps.log ?? (() => {});

  if (!deps.webhookSecret) {
    log("error", "STRIPE_WEBHOOK_SECRET is not set; refusing to process webhook events.");
    return { status: 500, body: { error: "Webhook secret is not configured." } };
  }
  if (!signature) return { status: 400, body: { error: "Missing stripe-signature header." } };

  let event: StripeEventLike;
  try {
    event = deps.constructEvent(rawBody, signature, deps.webhookSecret);
  } catch (error) {
    log("warn", `Rejected webhook with invalid signature: ${message(error)}`);
    return { status: 400, body: { error: "Invalid signature." } };
  }

  if (!HANDLED.has(event.type)) return { status: 200, body: { received: true, ignored: true } };
  if (!event.id) return { status: 400, body: { error: "Event has no id." } };

  try {
    // The raw checkout.session.completed payload has no line items; fetch them for one-time
    // payments (the only case the mapping reads them for).
    if (event.type === "checkout.session.completed") {
      const session = (event as CheckoutSessionCompletedEvent).data.object;
      if (session.mode === "payment" && session.payment_status === "paid") {
        session.line_items = await deps.fetchCheckoutLineItems(session.id);
      }
    }

    let update;
    try {
      update = applyStripeEvent(event, { priceIdToPlan: deps.priceIdToPlan });
    } catch (error) {
      if (error instanceof StripeEventMappingError) {
        log("error", `Cannot map Stripe event ${event.id}: ${error.message}`);
        return { status: 422, body: { error: "Event could not be mapped to a plan." } };
      }
      throw error;
    }
    if (!update) return { status: 200, body: { received: true, ignored: true } };

    const result = await applyStripeUpdateOnce(
      deps.db,
      { eventId: event.id, eventType: event.type },
      update,
    );
    switch (result.outcome) {
      case "duplicate":
        log("info", `Stripe event ${event.id} already processed; skipping.`);
        return { status: 200, body: { received: true, duplicate: true } };
      case "unknown_customer":
        log("warn", `Stripe event ${event.id} (${event.type}): no user for customer ${result.customerId}.`);
        return { status: 200, body: { received: true, ignored: true } };
      case "updated":
        return { status: 200, body: { received: true } };
    }
  } catch (error) {
    log("error", `Stripe event ${event.id} (${event.type}) failed: ${message(error)}`);
    return { status: 500, body: { error: "Failed to process event." } };
  }
}
