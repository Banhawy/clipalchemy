"use client";

import Link from "next/link";
import type { AnalysisView } from "@clipalchemy/db";
import { AnalysisMarkdown } from "@/components/AnalysisMarkdown";
import { IngredientsTable } from "@/components/IngredientsTable";
import { StatusStepper } from "@/components/StatusStepper";
import { Thumbnail } from "@/components/Thumbnail";
import { STATUS_LABEL, statusAnnouncement } from "@/lib/analysis-view";
import { analysisTypeLabel, categoryHrefForType, platformLabel } from "@/lib/categories";
import { useAnalysisPolling } from "./useAnalysisPolling";

export function AnalysisResult({ initial }: { initial: AnalysisView }) {
  const { analysis, error, stalled, retry } = useAnalysisPolling(initial);
  const inFlight = analysis.status === "pending" || analysis.status === "processing";
  const title = analysis.title?.trim() || (analysis.status === "complete" ? "Untitled" : "Your analysis");

  return (
    <article className="result" aria-labelledby="result-title">
      <header className="result-head">
        <Thumbnail url={analysis.thumbnailUrl} alt={`Thumbnail for ${title}`} className="result-thumb" />
        <div className="result-meta">
          <p className="kicker">
            <Link href="/analyses" className="cat-crumb">
              My analyses
            </Link>{" "}
            / {analysisTypeLabel(analysis.type)}
          </p>
          <h1 id="result-title">{title}</h1>
          <p className="result-source">
            <span className="badge">{platformLabel(analysis.platform)}</span>{" "}
            <a href={analysis.sourceUrl} target="_blank" rel="noopener noreferrer">
              View original video ↗
            </a>
          </p>
        </div>
      </header>

      <StatusStepper status={analysis.status} />

      {/* One polite live region: screen readers hear each status change. */}
      <p aria-live="polite" className="status-line">
        <span className={`badge badge-${analysis.status}`}>{STATUS_LABEL[analysis.status]}</span>{" "}
        <span className={inFlight ? "" : "sr-only"}>{statusAnnouncement(analysis.status)}</span>
      </p>

      {inFlight ? (
        <p className="muted">
          This can take a minute or two. You can leave this page open — it updates on its own.
        </p>
      ) : null}

      {error ? (
        <p role="alert" className="alert">
          {error}
        </p>
      ) : null}
      {stalled && inFlight ? (
        <button type="button" className="btn result-retry" onClick={retry}>
          Check again
        </button>
      ) : null}

      {analysis.status === "failed" ? (
        <div role="alert" className="alert result-failed">
          <strong>We couldn&apos;t finish this analysis.</strong>
          <p>{analysis.failureReason ?? "Something went wrong analyzing this video."}</p>
          <Link href={categoryHrefForType(analysis.type)} className="btn btn-primary result-try-again">
            Try again
          </Link>
        </div>
      ) : null}

      {analysis.status === "complete" ? (
        <>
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

          {analysis.transcriptEnglish ? (
            <details className="transcript">
              <summary>Transcript (English)</summary>
              <p>{analysis.transcriptEnglish}</p>
            </details>
          ) : null}
          {analysis.transcriptOtherLanguage ? (
            <details className="transcript">
              <summary>Transcript (original language)</summary>
              <p>{analysis.transcriptOtherLanguage}</p>
            </details>
          ) : null}
        </>
      ) : null}
    </article>
  );
}
