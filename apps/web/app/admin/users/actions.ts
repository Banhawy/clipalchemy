"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@clipalchemy/db";
import { requireAdmin } from "@/lib/admin-guard";
import {
  applyCreditDelta,
  canSetAdminFlag,
  parseCreditDelta,
  safeUsersReturnTo,
  withNotice,
} from "../admin-logic";

/** Server actions are public POST endpoints: each one re-checks admin access itself. */

function text(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function finish(returnTo: string, notice: string): never {
  revalidatePath("/admin/users");
  return redirect(withNotice(returnTo, notice));
}

/** Grant or revoke admin. An admin cannot revoke their own flag. */
export async function setAdminFlagAction(formData: FormData): Promise<void> {
  const { userId: actorId } = await requireAdmin();
  const returnTo = safeUsersReturnTo(text(formData, "returnTo"));
  const targetId = text(formData, "userId");
  const makeAdmin = text(formData, "makeAdmin") === "true";
  if (!targetId) return finish(returnTo, "invalid_request");

  const rule = canSetAdminFlag({ actorId, targetId, makeAdmin });
  if (!rule.ok) return finish(returnTo, rule.error);

  const result = await prisma.user.updateMany({ where: { id: targetId }, data: { isAdmin: makeAdmin } });
  return finish(returnTo, result.count === 0 ? "not_found" : "admin_updated");
}

/** Add or remove credits (whole number, balance floored at 0). */
export async function adjustCreditsAction(formData: FormData): Promise<void> {
  await requireAdmin();
  const returnTo = safeUsersReturnTo(text(formData, "returnTo"));
  const targetId = text(formData, "userId");
  if (!targetId) return finish(returnTo, "invalid_request");

  const parsed = parseCreditDelta(text(formData, "delta"));
  if (!parsed.ok) return finish(returnTo, parsed.error);

  const outcome = await prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { id: targetId }, select: { credits: true } });
    if (!user) return "not_found" as const;
    await tx.user.update({
      where: { id: targetId },
      data: { credits: applyCreditDelta(user.credits, parsed.delta) },
    });
    return "credits_updated" as const;
  });
  return finish(returnTo, outcome);
}
