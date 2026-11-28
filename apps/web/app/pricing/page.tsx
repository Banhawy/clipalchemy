import Link from "next/link";
import { prisma } from "@clipalchemy/db";
import { auth } from "@/auth";
import { SiteHeader } from "@/components/SiteHeader";
import { startCheckout, openCustomerPortal } from "@/app/actions/billing";
import { BILLING_ERROR_MESSAGES, isBillingErrorCode } from "@/lib/stripe/billing";
import { PLAN_CARDS } from "@/lib/stripe/plans";
import { getPricingState } from "@/lib/stripe/pricing-state";
import "../pricing.css";

export const metadata = {
  title: "Pricing · ClipAlchemy",
  description: "Subscribe for unlimited analyses, or buy a pack of credits.",
};

// Per-user (credits, plan) and reads the session: never prerender.
export const dynamic = "force-dynamic";

type SearchParams = Promise<{ checkout?: string; error?: string }>;

export default async function PricingPage({ searchParams }: { searchParams: SearchParams }) {
  const [{ checkout, error }, session] = await Promise.all([searchParams, auth()]);
  const userId = session?.user?.id;
  const user = userId
    ? await prisma.user.findUnique({
        where: { id: userId },
        select: { credits: true, subscriptionPlan: true, subscriptionStatus: true },
      })
    : null;
  const state = getPricingState(user);
  const errorMessage = isBillingErrorCode(error) ? BILLING_ERROR_MESSAGES[error] : null;

  return (
    <>
      <SiteHeader />
      <main className="content-page">
        <div className="pricing-page">
          <header className="pricing-intro">
            <p className="kicker">Pricing</p>
            <h1>Pick your plan</h1>
            <p className="muted">
              Subscribe for unlimited analyses, or buy a pack of credits — one credit per completed
              analysis.
            </p>
          </header>

          {errorMessage ? (
            <p role="alert" className="pricing-alert pricing-alert-error">
              {errorMessage}
            </p>
          ) : null}
          {checkout === "success" ? (
            <p role="status" className="pricing-alert pricing-alert-ok">
              Thanks! Your payment went through. It can take a few seconds for your plan or credits to
              update.
            </p>
          ) : null}
          {checkout === "canceled" ? (
            <p role="status" className="pricing-alert">
              Checkout canceled — you have not been charged.
            </p>
          ) : null}

          {state.signedIn ? (
            <>
              <div className="pricing-status">
                <span>
                  Current plan: <strong>{state.planLabel}</strong>
                </span>
                <span>
                  {state.subscribed ? (
                    <strong>Unlimited analyses</strong>
                  ) : (
                    <>
                      Credits: <strong>{state.credits}</strong>
                    </>
                  )}
                </span>
              </div>
              {state.outOfCredits ? (
                <p role="alert" className="pricing-alert pricing-alert-warn">
                  You&apos;re out of credits. Subscribe or buy more credits to analyze another video.
                </p>
              ) : null}
            </>
          ) : null}

          <ul className="pricing-grid">
            {PLAN_CARDS.map((plan) => {
              const isCurrent = state.currentPlanId === plan.id;
              return (
                <li key={plan.id}>
                  <section
                    className={`pricing-card${plan.highlight ? " pricing-card-highlight" : ""}`}
                    aria-labelledby={`plan-${plan.id}`}
                  >
                    {isCurrent ? (
                      <span className="pricing-badge">Current plan</span>
                    ) : plan.highlight ? (
                      <span className="pricing-badge">Best deal</span>
                    ) : null}
                    <h2 id={`plan-${plan.id}`}>{plan.name}</h2>
                    <p className="muted">{plan.description}</p>
                    <p className="pricing-price">
                      <span className="pricing-amount">{plan.price}</span>
                      {plan.period ? <span className="pricing-period">{plan.period}</span> : null}
                    </p>
                    <ul className="pricing-features">
                      {plan.features.map((feature) => (
                        <li key={feature}>{feature}</li>
                      ))}
                    </ul>
                    <div className="pricing-cta">
                      {!state.signedIn ? (
                        <Link
                          href={`/signin?callbackUrl=${encodeURIComponent("/pricing")}`}
                          className="btn btn-primary"
                        >
                          Sign in to buy
                        </Link>
                      ) : state.canManage ? (
                        <form action={openCustomerPortal}>
                          <button type="submit" className="btn">
                            Manage subscription
                          </button>
                        </form>
                      ) : (
                        <form action={startCheckout.bind(null, plan.id)}>
                          <button
                            type="submit"
                            className={plan.highlight ? "btn btn-primary" : "btn"}
                          >
                            {plan.period ? "Subscribe" : "Buy credits"}
                          </button>
                        </form>
                      )}
                    </div>
                  </section>
                </li>
              );
            })}
          </ul>

          <p className="pricing-fineprint">
            Payments are processed securely by Stripe. Subscriptions renew monthly and can be changed or
            cancelled any time from the customer portal.
          </p>
        </div>
      </main>
    </>
  );
}
