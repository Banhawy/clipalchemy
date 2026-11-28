import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import Resend from "next-auth/providers/resend";
import { PrismaAdapter } from "@auth/prisma-adapter";
import { prisma } from "@clipalchemy/db";
import { applyTokenToSession, applyUserToToken } from "./lib/auth-callbacks";

/**
 * Auth.js v5 configuration.
 *
 * - Prisma adapter => User/Account/VerificationToken rows live in Neon.
 * - JWT sessions => no DB hit (or Prisma on the edge) when reading a session.
 * - Config is a lazy function, so nothing here needs env vars at build time:
 *   AUTH_SECRET, AUTH_GOOGLE_ID/SECRET and AUTH_RESEND_KEY are read from the
 *   environment (Auth.js auto-detects the `AUTH_*` names) per request.
 */
export const { handlers, auth, signIn, signOut } = NextAuth(() => ({
  adapter: PrismaAdapter(prisma),
  providers: [Google, Resend({ from: process.env.EMAIL_FROM })],
  session: { strategy: "jwt" },
  pages: {
    signIn: "/signin",
    verifyRequest: "/signin/check-email",
    error: "/signin",
  },
  callbacks: {
    jwt({ token, user }) {
      return applyUserToToken(token, user);
    },
    session({ session, token }) {
      return applyTokenToSession(session, token);
    },
  },
}));
