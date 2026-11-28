"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { openPortalFlow, resolveBaseUrl, startCheckoutFlow, type BillingResult } from "@/lib/stripe/billing";
import { createBillingDeps } from "@/lib/stripe/billing-deps";

async function currentBaseUrl(): Promise<string> {
  const h = await headers();
  return resolveBaseUrl(process.env.NEXT_PUBLIC_APP_URL, {
    origin: h.get("origin"),
    host: h.get("x-forwarded-host") ?? h.get("host"),
    proto: h.get("x-forwarded-proto"),
  });
}

/** Send the user on to Stripe, or back to /pricing with a (fixed-vocabulary) error code. */
function finish(result: BillingResult): never {
  if (result.ok) redirect(result.url);
  redirect(`/pricing?error=${result.code}`);
}

/**
 * Pricing-page CTA: `<form action={startCheckout.bind(null, planId)}>`. Requires a session;
 * Stripe is only contacted lazily, so `next build` needs no env.
 */
export async function startCheckout(planId: string): Promise<void> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) redirect(`/signin?callbackUrl=${encodeURIComponent("/pricing")}`);
  finish(await startCheckoutFlow({ userId, planId }, createBillingDeps(await currentBaseUrl())));
}

/** "Manage subscription": opens the Stripe Billing Portal for the user's customer. */
export async function openCustomerPortal(): Promise<void> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) redirect(`/signin?callbackUrl=${encodeURIComponent("/pricing")}`);
  finish(await openPortalFlow({ userId }, createBillingDeps(await currentBaseUrl())));
}
