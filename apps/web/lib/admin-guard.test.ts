import { describe, expect, it } from "vitest";
import { decideAdminAccess } from "./admin-access";

describe("decideAdminAccess", () => {
  it("sends unauthenticated users to sign-in", () => {
    expect(decideAdminAccess({ userId: null, isAdmin: true })).toEqual({ allow: false, redirectTo: "/signin" });
    expect(decideAdminAccess({ userId: undefined, isAdmin: false })).toEqual({ allow: false, redirectTo: "/signin" });
    expect(decideAdminAccess({ userId: "", isAdmin: true })).toEqual({ allow: false, redirectTo: "/signin" });
  });
  it("sends signed-in non-admins home", () => {
    for (const isAdmin of [false, null, undefined]) {
      expect(decideAdminAccess({ userId: "u1", isAdmin })).toEqual({ allow: false, redirectTo: "/" });
    }
  });
  it("allows admins", () => {
    expect(decideAdminAccess({ userId: "u1", isAdmin: true })).toEqual({ allow: true, userId: "u1" });
  });
});
