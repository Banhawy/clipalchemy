import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";

export default function HomePage() {
  return (
    <>
      <SiteHeader />
      <main className="landing">
        <section className="hero">
          <p className="kicker">ClipAlchemy</p>
          <h1>Turn any video into something you can actually use.</h1>
          <p className="lead">
            Paste a link from Instagram, TikTok, YouTube, or Facebook and get a clean,
            structured write-up &mdash; a recipe, a how-to, or your own custom analysis.
          </p>
          <p>
            <Link href="/categories" className="btn btn-primary hero-cta">
              Choose a category
            </Link>
          </p>
        </section>
      </main>
    </>
  );
}
