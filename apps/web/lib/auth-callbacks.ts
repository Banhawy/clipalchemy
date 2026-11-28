/**
 * Pure mapping logic for the Auth.js `jwt` / `session` callbacks, extracted from
 * `auth.ts` so it can be unit-tested without Auth.js, Prisma, or the network.
 */

export type TokenClaims = {
  id?: string;
  isAdmin?: boolean;
  [key: string]: unknown;
};

export type AuthUserLike = {
  id?: string | null;
  isAdmin?: boolean | null;
};

/**
 * `jwt` callback body. `user` is only present on the sign-in request (it is the
 * row returned by the Prisma adapter); on later requests we keep what is already
 * in the token.
 */
export function applyUserToToken<T extends TokenClaims>(token: T, user?: AuthUserLike | null): T {
  if (!user) return token;
  if (user.id) token.id = user.id;
  token.isAdmin = user.isAdmin === true;
  return token;
}

/**
 * `session` callback body: copy the token claims onto `session.user`.
 * `sub` is the fallback id Auth.js always sets on the token.
 */
export function applyTokenToSession<S extends { user: { id?: string; isAdmin?: boolean } }>(
  session: S,
  token: TokenClaims & { sub?: string },
): S {
  const id = token.id ?? token.sub;
  if (id) session.user.id = id;
  session.user.isAdmin = token.isAdmin === true;
  return session;
}
