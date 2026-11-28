import Link from "next/link";
import { listCustomCategories, prisma, type CustomCategoryView } from "@clipalchemy/db";
import { auth } from "@/auth";
import { NEW_CUSTOM_CATEGORY_HREF, customCategoryHref, templateCountLabel } from "@/lib/custom-categories";
import "../custom-categories.css";

/**
 * "Your Custom Categories" on the Categories page (slice #39). Signed-out visitors get a
 * sign-in nudge (no DB access); signed-in users get their own categories as cards plus a
 * "Create Custom Category" card. Every Custom Category collapses to the `custom` Analysis Type.
 */
export async function CustomCategoriesSection() {
  const session = await auth();
  const userId = session?.user?.id;

  if (!userId) {
    return (
      <section aria-labelledby="custom-heading">
        <h2 id="custom-heading" className="cat-section-title">
          Your Custom Categories
        </h2>
        <p className="muted">
          <Link href="/signin?callbackUrl=%2Fcategories" className="cat-crumb cc-link">
            Sign in
          </Link>{" "}
          to create your own categories with custom prompts.
        </p>
      </section>
    );
  }

  let categories: CustomCategoryView[] | null = null;
  try {
    categories = await listCustomCategories(prisma, userId);
  } catch (cause) {
    console.error("CustomCategoriesSection: could not load Custom Categories", cause);
  }

  return (
    <section aria-labelledby="custom-heading">
      <h2 id="custom-heading" className="cat-section-title">
        Your Custom Categories
      </h2>
      {categories === null ? (
        <p role="alert" className="alert cat-alert">
          We couldn&apos;t load your Custom Categories. Please refresh the page.
        </p>
      ) : (
        <ul className="cat-grid">
          {categories.map((c) => (
            <li key={c.id}>
              <Link href={customCategoryHref(c.id)} className="cat-card">
                <span className="cat-emoji" aria-hidden="true">
                  ✨
                </span>
                <span className="cat-title">
                  {c.name} {c.isPublic ? <span className="badge">Public</span> : null}
                </span>
                <span className="cat-desc">{c.description ?? "No description yet."}</span>
                <span className="cc-card-meta">{templateCountLabel(c.templateCount)}</span>
                <span className="cat-cta">Open →</span>
              </Link>
            </li>
          ))}
          <li>
            <Link href={NEW_CUSTOM_CATEGORY_HREF} className="cat-card cc-new-card">
              <span className="cat-emoji" aria-hidden="true">
                ＋
              </span>
              <span className="cat-title">Create Custom Category</span>
              <span className="cat-desc">
                Write your own prompts and run them on any supported video.
              </span>
            </Link>
          </li>
        </ul>
      )}
    </section>
  );
}
