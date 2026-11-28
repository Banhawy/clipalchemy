import Link from "next/link";
import { redirect } from "next/navigation";
import { listAnalysesForUser, prisma } from "@clipalchemy/db";
import { auth } from "@/auth";
import { SiteHeader } from "@/components/SiteHeader";
import { Thumbnail } from "@/components/Thumbnail";
import { STATUS_LABEL, analysisDisplayTitle, formatRelativeTime } from "@/lib/analysis-view";
import { analysisTypeLabel, platformLabel } from "@/lib/categories";
import { requireUserId } from "@/lib/guards";

export const metadata = { title: "My analyses · ClipAlchemy" };
export const dynamic = "force-dynamic";

export default async function AnalysesPage() {
  const userId = requireUserId(await auth(), redirect);
  const { items, nextCursor } = await listAnalysesForUser(prisma, userId, { limit: 50 });
  const now = Date.now();

  return (
    <>
      <SiteHeader />
      <main className="content-page">
        <section className="wide-panel" aria-labelledby="history-heading">
          <p className="kicker">My analyses</p>
          <h1 id="history-heading">Your analyses</h1>
          {items.length === 0 ? (
            <div className="empty-state">
              <p className="muted">You haven&apos;t analyzed any videos yet.</p>
              <Link href="/categories" className="btn btn-primary empty-cta">
                Analyze your first video
              </Link>
            </div>
          ) : (
            <ul className="analysis-list">
              {items.map((a) => (
                <li key={a.id}>
                  <Link href={`/analyses/${a.id}`} className="history-row">
                    <Thumbnail
                      url={a.thumbnailUrl}
                      alt=""
                      className="history-thumb"
                      sizes="96px"
                    />
                    <span className="history-body">
                      <span className="analysis-title">{analysisDisplayTitle(a)}</span>
                      <span className="history-meta">
                        <span className="badge">{analysisTypeLabel(a.type)}</span>
                        <span className="muted">{platformLabel(a.platform)}</span>
                        <span className="muted">
                          <time dateTime={a.createdAt}>{formatRelativeTime(a.createdAt, now)}</time>
                        </span>
                      </span>
                    </span>
                    <span className={`badge badge-${a.status}`}>{STATUS_LABEL[a.status]}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {nextCursor ? (
            // The query already supports `cursor`; pagination UI is a later enhancement.
            <p className="muted">Showing your 50 most recent analyses.</p>
          ) : null}
        </section>
      </main>
    </>
  );
}
