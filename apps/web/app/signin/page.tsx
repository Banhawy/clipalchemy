import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { authErrorMessage, safeRedirectPath } from "@/lib/guards";
import { signInWithEmail, signInWithGoogle } from "./actions";

export const metadata = { title: "Sign in · ClipAlchemy" };

type SearchParams = Promise<{ error?: string; callbackUrl?: string }>;

export default async function SignInPage({ searchParams }: { searchParams: SearchParams }) {
  const { error, callbackUrl } = await searchParams;
  const redirectTo = safeRedirectPath(callbackUrl);

  const session = await auth();
  if (session?.user) redirect(redirectTo);

  const message = authErrorMessage(error);

  return (
    <main className="panel-page">
      <section className="panel">
        <p className="kicker">ClipAlchemy</p>
        <h1>Sign in</h1>
        <p className="muted">No password needed. We&apos;ll email you a magic link, or use Google.</p>

        {message ? (
          <p className="alert" role="alert">
            {message}
          </p>
        ) : null}

        <form action={signInWithEmail} className="stack">
          <input type="hidden" name="redirectTo" value={redirectTo} />
          <label htmlFor="email">Email</label>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            required
          />
          <button type="submit" className="btn btn-primary">
            Email me a magic link
          </button>
        </form>

        <div className="divider">
          <span>or</span>
        </div>

        <form action={signInWithGoogle}>
          <input type="hidden" name="redirectTo" value={redirectTo} />
          <button type="submit" className="btn">
            Continue with Google
          </button>
        </form>
      </section>
    </main>
  );
}
