import { describe, expect, it } from "vitest";
import { applyTokenToSession, applyUserToToken, type TokenClaims } from "./auth-callbacks";

describe("applyUserToToken", () => {
  it("copies id and isAdmin from the user on sign-in", () => {
    const token = applyUserToToken({ sub: "x" }, { id: "u1", isAdmin: true });
    expect(token).toMatchObject({ id: "u1", isAdmin: true });
  });

  it("defaults isAdmin to false when the user has no flag", () => {
    expect(applyUserToToken<TokenClaims>({}, { id: "u1" }).isAdmin).toBe(false);
  });

  it("leaves the token untouched on subsequent requests (no user)", () => {
    const token = { id: "u1", isAdmin: true };
    expect(applyUserToToken(token, undefined)).toEqual({ id: "u1", isAdmin: true });
  });
});

describe("applyTokenToSession", () => {
  it("copies id and isAdmin onto session.user", () => {
    const session = applyTokenToSession(
      { user: { id: "", isAdmin: false } },
      { id: "u1", isAdmin: true },
    );
    expect(session.user).toEqual({ id: "u1", isAdmin: true });
  });

  it("falls back to token.sub when id is missing", () => {
    const session = applyTokenToSession({ user: { id: "" } }, { sub: "sub-1" });
    expect(session.user.id).toBe("sub-1");
    expect((session.user as { isAdmin?: boolean }).isAdmin).toBe(false);
  });

  it("does not grant admin on a missing/invalid claim", () => {
    const session = applyTokenToSession({ user: {} }, { id: "u1", isAdmin: "yes" as never });
    expect((session.user as { isAdmin?: boolean }).isAdmin).toBe(false);
  });
});
