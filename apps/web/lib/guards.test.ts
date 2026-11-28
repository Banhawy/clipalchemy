import { describe, expect, it } from "vitest";
import { authErrorMessage, parseEmail, requireUserId, safeRedirectPath } from "./guards";

class Redirected extends Error {
  constructor(public path: string) {
    super(`redirect:${path}`);
  }
}
const fakeRedirect = (path: string): never => {
  throw new Redirected(path);
};

describe("requireUserId", () => {
  it("returns the user id for an authenticated session", () => {
    expect(requireUserId({ user: { id: "u1" } }, fakeRedirect)).toBe("u1");
  });

  it.each([null, undefined, {}, { user: null }, { user: {} }, { user: { id: "" } }])(
    "redirects to /signin for %j",
    (session) => {
      expect(() => requireUserId(session, fakeRedirect)).toThrow(new Redirected("/signin"));
    },
  );
});

describe("safeRedirectPath", () => {
  it("allows relative in-app paths", () => {
    expect(safeRedirectPath("/account")).toBe("/account");
    expect(safeRedirectPath("/a/b?c=1")).toBe("/a/b?c=1");
  });

  it.each(["//evil.com", "https://evil.com", "/\\evil.com", "evil", "", undefined, 42])(
    "rejects %j and falls back",
    (value) => {
      expect(safeRedirectPath(value)).toBe("/account");
    },
  );

  it("uses a custom fallback", () => {
    expect(safeRedirectPath("//x", "/")).toBe("/");
  });
});

describe("parseEmail", () => {
  it("trims and lowercases valid emails", () => {
    expect(parseEmail("  Foo@Example.COM ")).toBe("foo@example.com");
  });

  it.each(["", "   ", "nope", "a@b", "a b@c.com", null, undefined, 5, "a@".padEnd(260, "x") + ".com"])(
    "rejects %j",
    (value) => {
      expect(parseEmail(value)).toBeNull();
    },
  );
});

describe("authErrorMessage", () => {
  it("returns null when there is no error", () => {
    expect(authErrorMessage(undefined)).toBeNull();
    expect(authErrorMessage("")).toBeNull();
  });

  it("maps known codes and falls back for unknown ones", () => {
    expect(authErrorMessage("InvalidEmail")).toMatch(/valid email/);
    expect(authErrorMessage("SomethingNew")).toMatch(/try again/);
  });
});
