import Link from "next/link";

export const metadata = { title: "Check your email · ClipAlchemy" };

export default function CheckEmailPage() {
  return (
    <main className="panel-page">
      <section className="panel">
        <p className="kicker">ClipAlchemy</p>
        <h1>Check your email</h1>
        <p className="lead">
          We sent you a sign-in link. Open it on this device to finish signing in.
        </p>
        <p className="muted">
          Nothing arrived? Check spam, or <Link href="/signin">try again</Link>.
        </p>
      </section>
    </main>
  );
}
