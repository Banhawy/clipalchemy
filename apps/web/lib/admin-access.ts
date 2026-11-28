/** Pure admin access decision (no Auth.js / Next imports, so it is unit-testable). */
import { SIGN_IN_PATH } from "./guards";

export const NON_ADMIN_REDIRECT = "/";

export type AdminAccessDecision =
  | { allow: true; userId: string }
  | { allow: false; redirectTo: typeof SIGN_IN_PATH | typeof NON_ADMIN_REDIRECT };

/** `userId` null = not signed in. `isAdmin` must come from the database, not the JWT. */
export function decideAdminAccess(input: {
  userId: string | null | undefined;
  isAdmin: boolean | null | undefined;
}): AdminAccessDecision {
  if (!input.userId) return { allow: false, redirectTo: SIGN_IN_PATH };
  if (input.isAdmin !== true) return { allow: false, redirectTo: NON_ADMIN_REDIRECT };
  return { allow: true, userId: input.userId };
}
