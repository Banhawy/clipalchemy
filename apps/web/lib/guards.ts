/** Pure helpers for auth-gated pages and the sign-in forms (no Auth.js imports). */

export const SIGN_IN_PATH = "/signin";
export const DEFAULT_REDIRECT = "/account";

type SessionLike = { user?: { id?: string | null } | null } | null | undefined;

/**
 * Returns the signed-in user's id, or calls `redirectFn` (Next's `redirect`, which
 * never returns) when there is no authenticated user.
 */
export function requireUserId(
  session: SessionLike,
  redirectFn: (path: string) => never,
): string {
  const id = session?.user?.id;
  if (!id) return redirectFn(SIGN_IN_PATH);
  return id;
}

/**
 * Only allow same-origin relative redirect targets (blocks open redirects such as
 * `//evil.com` or `https://evil.com`). Falls back to `fallback`.
 */
export function safeRedirectPath(value: unknown, fallback: string = DEFAULT_REDIRECT): string {
  if (typeof value !== "string") return fallback;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return fallback;
  return value;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Normalises and validates a submitted email; returns null when invalid. */
export function parseEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (email.length === 0 || email.length > 254) return null;
  return EMAIL_RE.test(email) ? email : null;
}

const ERROR_MESSAGES: Record<string, string> = {
  InvalidEmail: "Please enter a valid email address.",
  AccessDenied: "Access denied.",
  Verification: "That sign-in link is invalid or has expired. Request a new one.",
  OAuthAccountNotLinked:
    "That email is already registered with a different sign-in method. Use the original method.",
  Configuration: "Sign-in is not configured correctly on the server.",
};

export function authErrorMessage(code: unknown): string | null {
  if (typeof code !== "string" || code.length === 0) return null;
  return ERROR_MESSAGES[code] ?? "Something went wrong signing you in. Please try again.";
}
