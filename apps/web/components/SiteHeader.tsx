import Link from "next/link";
import { auth } from "@/auth";

/** Small server component: Categories always; History + Account when signed in, Sign in otherwise. */
export async function SiteHeader() {
  const session = await auth();
  return (
    <header className="site-header">
      <Link href="/" className="brand">
        ClipAlchemy
      </Link>
      <nav className="nav-group" aria-label="Main">
        <Link href="/categories" className="nav-link">
          Categories
        </Link>
        <Link href="/pricing" className="nav-link">
          Pricing
        </Link>
        {session?.user ? (
          <>
            <Link href="/analyses" className="nav-link">
              My analyses
            </Link>
            {session.user.isAdmin ? (
              <Link href="/admin" className="nav-link">
                Admin
              </Link>
            ) : null}
            <Link href="/account" className="nav-link">
              Account
            </Link>
          </>
        ) : (
          <Link href="/signin" className="nav-link">
            Sign in
          </Link>
        )}
      </nav>
    </header>
  );
}
