import { NextResponse } from "next/server";
import { prisma } from "@clipalchemy/db";
import { getStripe } from "@/lib/stripe/client";
import { buildPriceIdToPlan } from "@/lib/stripe/plans";
import { handleStripeWebhook } from "@/lib/stripe/webhook";

// Raw body + Node crypto for signature verification; never cache.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Thin adapter: all logic lives in `handleStripeWebhook`. Deps are built per request (no env at import). */
export async function POST(request: Request) {
  // The RAW body: Stripe signs the exact bytes, so do not use `request.json()`.
  const rawBody = await request.text();
  const response = await handleStripeWebhook(
    { rawBody, signature: request.headers.get("stripe-signature") },
    {
      webhookSecret: process.env.STRIPE_WEBHOOK_SECRET?.trim() || undefined,
      constructEvent: (body, signature, secret) =>
        getStripe().webhooks.constructEvent(body, signature, secret),
      fetchCheckoutLineItems: (sessionId) => getStripe().checkout.sessions.listLineItems(sessionId),
      priceIdToPlan: buildPriceIdToPlan(process.env),
      db: prisma,
      log: (level, msg) => console[level === "info" ? "log" : level](`[stripe-webhook] ${msg}`),
    },
  );
  return NextResponse.json(response.body, { status: response.status });
}
