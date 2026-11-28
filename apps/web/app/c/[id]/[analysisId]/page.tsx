import Link from "next/link";
import { notFound } from "next/navigation";
import { AnalysisMarkdown } from "@/components/AnalysisMarkdown";
import { IngredientsTable } from "@/components/IngredientsTable";
import { SiteHeader } from "@/components/SiteHeader";
import { Thumbnail } from "@/components/Thumbnail";
import { platformLabel } from "@/lib/categories";
import { customCategoryHref, publicCategoryHref, transcriptSections } from "@/lib/custom-categories";
import { NOT_FOUND_METADATA, formatPublicDate, publicAnalysisMetadata } from "@/lib/public-share";
import "../../../custom-categories.css";
import { loadPublicAnalysis } from "../../data";

type Params = Promise<{ id: string; analysisId: string }>;

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Params }) {
  const { id, analysisId } = await params;
  const page = await loadPublicAnalysis(id, analysisId);
  return page ? publicAnalysisMetadata(page) : NOT_FOUND_METADATA;
}

/**
 * Read-only public view of one complete Analysis, reachable only through the public Category
 * it belongs to. Receives the whitelisted `PublicAnalysisView` only: no owner, prompt,
 * template or processing metadata exists on this page's data.
 */
export default async function PublicAnalysisPage({ params }: { params: Params }) {
  const { id, analysisId } = await params;
  const page = await loadPublicAnalysis(id, analysisId);
  if (!page) notFound();
  const { category, analysis, isOwnerPreview } = page;
  const title = analysis.title?.trim() || "Untitled";
  const transcripts = transcriptSections(analysis);

  return (
    <>
      <SiteHeader />
      <main className="content-page">
        <article className="result" aria-labelledby="result-title">
          {isOwnerPreview ? (
            <p className="cc-banner" role="note">
              Private — only you can see this.{" "}
              <Link href={customCategoryHref(category.id)} className="cc-link">
                Manage sharing
              </Link>
            </p>
          ) : null}
          <header className="result-head">
            <Thumbnail url={analysis.thumbnailUrl} alt={`Thumbnail for ${title}`} className="result-thumb" />
            <div className="result-meta">
              <p className="kicker">
                <Link href={publicCategoryHref(category.id)} className="cat-crumb">
                  {category.name}
                </Link>
              </p>
              <h1 id="result-title">{title}</h1>
              <p className="result-source">
                <span className="badge">{platformLabel(analysis.platform)}</span>{" "}
                {analysis.completedAt ? (
                  <time dateTime={analysis.completedAt} className="muted">
                    {formatPublicDate(analysis.completedAt)}
                  </time>
                ) : null}{" "}
                <a href={analysis.sourceUrl} target="_blank" rel="noopener noreferrer">
                  View original video ↗
                </a>
              </p>
            </div>
          </header>

          <IngredientsTable ingredients={analysis.ingredients} />

          {analysis.output ? (
            <section aria-labelledby="output-heading" className="result-section">
              <h2 id="output-heading" className="sr-only">
                Write-up
              </h2>
              <AnalysisMarkdown markdown={analysis.output} />
            </section>
          ) : (
            <p className="muted">This analysis finished without any text output.</p>
          )}

          {transcripts.map((t) => (
            <details key={t.key} className="transcript">
              <summary>{t.label}</summary>
              <p>{t.text}</p>
            </details>
          ))}

          <p className="muted cc-public-foot">
            Made with{" "}
            <Link href="/" className="cc-link">
              ClipAlchemy
            </Link>
            .
          </p>
        </article>
      </main>
    </>
  );
}
