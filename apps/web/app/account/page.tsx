import Link from "next/link";
import { redirect } from "next/navigation";
import { prisma } from "@clipalchemy/db";
import { auth } from "@/auth";
import { openCustomerPortal } from "@/app/actions/billing";
import { requireUserId } from "@/lib/guards";
import { getPricingState } from "@/lib/stripe/pricing-state";
import { signOutAction } from "../signin/actions";

export const metadata = { title: "Account · ClipAlchemy" };

export default async function AccountPage() {
  const session = await auth();
  const userId = requireUserId(session, redirect);

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      name: true,
      email: true,
      image: true,
      credits: true,
      subscriptionPlan: true,
      subscriptionStatus: true,
    },
  });
  // Session outlived its user row (e.g. deleted account): force re-auth.
  if (!user) redirect("/signin");

  const billing = getPricingState(user);

  return (
    <main className="panel-page">
      <section className="panel">
        <p className="kicker">Account</p>
        <div className="profile">
          {user.image ? (
            <img src={user.image} alt="" width={56} height={56} className="avatar" />
          ) : null}
          <div>
            <h1>{user.name ?? "Your account"}</h1>
            <p className="muted">{user.email}</p>
          </div>
        </div>

        <dl className="facts">
          <div>
            <dt>Plan</dt>
            <dd>{billing.planLabel}</dd>
          </div>
          <div>
            <dt>Credits</dt>
            <dd>{billing.subscribed ? "Unlimited" : user.credits}</dd>
          </div>
        </dl>

        <div className="stack">
          {billing.canManage ? (
            <form action={openCustomerPortal}>
              <button type="submit" className="btn btn-primary">
                Manage subscription
              </button>
            </form>
          ) : (
            <Link href="/pricing" className="btn btn-primary">
              {billing.outOfCredits ? "Get more credits" : "Upgrade"}
            </Link>
          )}

          <form action={signOutAction}>
            <button type="submit" className="btn">
              Sign out
            </button>
          </form>
        </div>
      </section>
    </main>
  );
}
