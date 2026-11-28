/** Production wiring of `BillingDeps` (real Stripe + Prisma). Everything is built per call, lazily. */
import { prisma } from "@clipalchemy/db";
import { getStripe, StripeNotConfiguredError } from "./client";
import { BillingNotConfiguredError, type BillingDeps } from "./billing";

function stripeOrThrow() {
  try {
    return getStripe();
  } catch (error) {
    if (error instanceof StripeNotConfiguredError) throw new BillingNotConfiguredError(error.message);
    throw error;
  }
}

export function createBillingDeps(baseUrl: string): BillingDeps {
  return {
    env: process.env,
    baseUrl,
    getUser: (userId) =>
      prisma.user.findUnique({
        where: { id: userId },
        select: { email: true, name: true, paymentProcessorUserId: true },
      }),
    async claimCustomerId(userId, customerId) {
      await prisma.user.updateMany({
        where: { id: userId, paymentProcessorUserId: null },
        data: { paymentProcessorUserId: customerId },
      });
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { paymentProcessorUserId: true },
      });
      return user?.paymentProcessorUserId ?? customerId;
    },
    stripe: {
      createCustomer: ({ email, name, userId }) =>
        stripeOrThrow().customers.create({ email, ...(name ? { name } : {}), metadata: { userId } }),
      createCheckoutSession: (p) =>
        stripeOrThrow().checkout.sessions.create({
          customer: p.customerId,
          mode: p.mode,
          line_items: [{ price: p.priceId, quantity: 1 }],
          success_url: p.successUrl,
          cancel_url: p.cancelUrl,
          client_reference_id: p.userId,
          metadata: { userId: p.userId, planId: p.planId },
          allow_promotion_codes: true,
          ...(p.automaticTax ? { automatic_tax: { enabled: true }, customer_update: { address: "auto" } } : {}),
        }),
      createPortalSession: ({ customerId, returnUrl }) =>
        stripeOrThrow().billingPortal.sessions.create({ customer: customerId, return_url: returnUrl }),
    },
    log: (message, error) => console.error(message, error instanceof Error ? error.message : error),
  };
}
