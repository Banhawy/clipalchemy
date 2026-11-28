import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import { BUILT_IN_CATEGORIES } from "@/lib/categories";
import { CustomCategoriesSection } from "./CustomCategoriesSection";

export const metadata = {
  title: "Categories · ClipAlchemy",
  description: "Pick what you want to turn a video into.",
};

export default function CategoriesPage() {
  return (
    <>
      <SiteHeader />
      <main className="content-page">
        <div className="cat-page">
          <header className="cat-intro">
            <p className="kicker">Categories</p>
            <h1>What should we make from your video?</h1>
            <p className="muted">
              Pick a category, paste a public video link, and get a clean, structured write-up.
            </p>
          </header>

          <section aria-labelledby="built-in-heading">
            <h2 id="built-in-heading" className="cat-section-title">
              Built-in categories
            </h2>
            <ul className="cat-grid">
              {BUILT_IN_CATEGORIES.map((c) => (
                <li key={c.slug}>
                  {c.available ? (
                    <Link href={`/categories/${c.slug}`} className="cat-card">
                      <span className="cat-emoji" aria-hidden="true">
                        {c.emoji}
                      </span>
                      <span className="cat-title">{c.title}</span>
                      <span className="cat-desc">{c.description}</span>
                      <span className="cat-cta">Start →</span>
                    </Link>
                  ) : (
                    <div className="cat-card cat-card-disabled" aria-disabled="true">
                      <span className="cat-emoji" aria-hidden="true">
                        {c.emoji}
                      </span>
                      <span className="cat-title">
                        {c.title} <span className="badge badge-soon">Coming Soon</span>
                      </span>
                      <span className="cat-desc">{c.description}</span>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>

          {/* Extension point: slice #39 renders the signed-in user's Custom Categories here. */}
          <CustomCategoriesSection />
        </div>
      </main>
    </>
  );
}
