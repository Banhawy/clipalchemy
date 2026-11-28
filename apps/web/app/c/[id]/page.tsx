import Link from "next/link";
import { notFound } from "next/navigation";
import { SiteHeader } from "@/components/SiteHeader";
import { Thumbnail } from "@/components/Thumbnail";
import { platformLabel } from "@/lib/categories";
import { customCategoryHref, publicAnalysisHref } from "@/lib/custom-categories";
import { NOT_FOUND_METADATA, formatPublicDate, publicCategoryMetadata } from "@/lib/public-share";
import "../../custom-categories.css";
import { loadPublicCategory } from "../data";

type Params = Promise<{ id: string }>;

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Params }) {
  const { id } = await params;
  const page = await loadPublicCategory(id);
  return page ? publicCategoryMetadata(page) : NOT_FOUND_METADATA;
}

/** Public Custom Category page: no sign-in needed. Private / missing → 404 (existence is not revealed). */
export default async function PublicCategoryPage({ params }: { params: Params }) {
  const { id } = await params;
  const page = await loadPublicCategory(id);
  if (!page) notFound();
  const { category, analyses, isOwnerPreview } = page;

  return (
    <>
      <SiteHeader />
      <main className="content-page">
        <div className="cc-public-head">
          {isOwnerPreview ? (
            <p className="cc-banner" role="note">
              Private — only you can see this.{" "}
              <Link href={customCategoryHref(category.id)} className="cc-link">
                Manage sharing
              </Link>
            </p>
          ) : null}
          <header>
            <p className="kicker">Shared category</p>
            <h1 className="cc-public-title-h1">{category.name}</h1>
            {category.description ? <p className="muted">{category.description}</p> : null}
          </header>

          {analyses.length === 0 ? (
            <p className="muted">No completed analyses to show yet.</p>
          ) : (
            <ul className="cc-public-grid" aria-label={`Analyses in ${category.name}`}>
              {analyses.map((a) => {
                const title = a.title?.trim() || "Untitled";
                return (
                  <li key={a.id}>
                    <Link href={publicAnalysisHref(category.id, a.id)} className="cc-public-card">
                      <Thumbnail url={a.thumbnailUrl} alt="" sizes="(max-width: 640px) 100vw, 224px" />
                      <span className="cc-public-title">{title}</span>
                      <span className="cc-public-meta">
                        <span className="badge">{platformLabel(a.platform)}</span>
                        {a.completedAt ? (
                          <time dateTime={a.completedAt}>{formatPublicDate(a.completedAt)}</time>
                        ) : null}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}

          <p className="muted cc-public-foot">
            Made with{" "}
            <Link href="/" className="cc-link">
              ClipAlchemy
            </Link>{" "}
            — turn any video into structured notes.
          </p>
        </div>
      </main>
    </>
  );
}
