/**
 * Admin access control.
 *
 * `decideAdminAccess` (in admin-access.ts, unit-tested) is the pure decision. `requireAdmin` wires it to the
 * Auth.js session AND a fresh DB read of `User.isAdmin`: the `isAdmin` claim in the JWT is
 * only refreshed at sign-in, so a demoted admin would otherwise keep access until their
 * token expires. Call `requireAdmin()` in the admin layout AND at the top of every admin
 * server action / route handler — the layout alone does not protect actions, which are
 * directly invocable POST endpoints.
 */
import { redirect } from "next/navigation";
import { prisma } from "@clipalchemy/db";
import { auth } from "@/auth";
import { decideAdminAccess } from "./admin-access";
import { SIGN_IN_PATH } from "./guards";

export { decideAdminAccess, NON_ADMIN_REDIRECT, type AdminAccessDecision } from "./admin-access";

/** Returns the admin's user id, or redirects (never returns) when access is denied. */
export async function requireAdmin(): Promise<{ userId: string }> {
  const session = await auth();
  const userId = session?.user?.id ?? null;
  if (!userId) return redirect(SIGN_IN_PATH);

  const row = await prisma.user.findUnique({ where: { id: userId }, select: { isAdmin: true } });
  const decision = decideAdminAccess({ userId, isAdmin: row?.isAdmin });
  if (!decision.allow) return redirect(decision.redirectTo);
  return { userId: decision.userId };
}
