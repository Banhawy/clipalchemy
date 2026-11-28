"use server";

import { redirect } from "next/navigation";
import { signIn, signOut } from "@/auth";
import { parseEmail, safeRedirectPath } from "@/lib/guards";

export async function signInWithEmail(formData: FormData) {
  const email = parseEmail(formData.get("email"));
  if (!email) redirect("/signin?error=InvalidEmail");
  // Sends the magic link; Auth.js then redirects to pages.verifyRequest.
  await signIn("resend", { email, redirectTo: safeRedirectPath(formData.get("redirectTo")) });
}

export async function signInWithGoogle(formData: FormData) {
  await signIn("google", { redirectTo: safeRedirectPath(formData.get("redirectTo")) });
}

export async function signOutAction() {
  await signOut({ redirectTo: "/" });
}
