import { PLANS, isPlanId, isSubscribed, type PlanId } from "@clipalchemy/db";

export interface PricingUser {
  credits: number;
  subscriptionPlan: string | null;
  subscriptionStatus: string | null;
}

export interface PricingState {
  signedIn: boolean;
  subscribed: boolean;
  /** Has a billing relationship worth opening the portal for (subscribed or past due). */
  canManage: boolean;
  credits: number | null;
  /** Plan whose card is marked "Current plan" (subscribed users only). */
  currentPlanId: PlanId | null;
  /** Human label: "Pro", "Pro (cancels at period end)", "Free". */
  planLabel: string;
  /** The old app's out-of-credits alert: no credits left and not subscribed. */
  outOfCredits: boolean;
}

const STATUS_NOTE: Record<string, string> = {
  cancel_at_period_end: " (cancels at period end)",
  past_due: " (payment past due)",
};

export function planLabelFor(user: Pick<PricingUser, "subscriptionPlan" | "subscriptionStatus">): string {
  const { subscriptionPlan: plan, subscriptionStatus: status } = user;
  // No plan, never subscribed, or cancelled (`deleted`): back to Free.
  if (!plan || !status || status === "deleted") return "Free";
  const name = isPlanId(plan) ? PLANS[plan].name : plan;
  return `${name}${STATUS_NOTE[status] ?? ""}`;
}

export function getPricingState(user: PricingUser | null): PricingState {
  if (!user) {
    return {
      signedIn: false,
      subscribed: false,
      canManage: false,
      credits: null,
      currentPlanId: null,
      planLabel: "Free",
      outOfCredits: false,
    };
  }
  const subscribed = isSubscribed(user);
  const plan = user.subscriptionPlan;
  return {
    signedIn: true,
    subscribed,
    canManage: subscribed || user.subscriptionStatus === "past_due",
    credits: user.credits,
    currentPlanId: subscribed && plan && isPlanId(plan) ? plan : null,
    planLabel: planLabelFor(user),
    outOfCredits: !subscribed && user.credits <= 0,
  };
}
