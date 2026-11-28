/**
 * Pure helpers for the public Custom Category pages (slice #40): SEO / Open Graph metadata,
 * text excerpts, dates, and the copy that tells owners exactly what sharing exposes.
 * No React, no Next runtime, no DB. Unit-tested in `public-share.test.ts`.
 */
import type { Metadata } from "next";
import type { PublicAnalysisPage, PublicCategoryPage } from "@clipalchemy/db";
import { safeImageUrl } from "./analysis-view";
import { platformLabel } from "./categories";

export const SITE_NAME = "ClipAlchemy";

/** Shown next to the visibility toggle: what a public category does and does not expose. */
export const PUBLIC_EXPOSES = [
  "The category's name and description",
  "Its completed Analyses: title, thumbnail, Output, ingredients, transcripts, platform and a link to the original video",
] as const;
export const PUBLIC_HIDES = [
  "Your Prompt Templates and prompts",
  "Your name, email or account",
  "Analyses that are still running or failed",
] as const;

/**
 * First `max` characters of a markdown Output as plain text: headings / emphasis / list
 * markers / links / code fences stripped, whitespace collapsed, ellipsis when cut.
 */
export function plainTextExcerpt(markdown: string | null | undefined, max = 160): string {
  if (!markdown) return "";
  const text = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/[*_`~|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

/** "Mar 3, 2026" (UTC, so server and client agree). "" for null / unparsable. */
export function formatPublicDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  return new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(t);
}

/** Absolute share URL for a path; falls back to the bare path when the origin is unknown. */
export function absoluteShareUrl(origin: string | null | undefined, path: string): string {
  if (!origin) return path;
  return `${origin.replace(/\/+$/, "")}${path}`;
}

function socialMeta(opts: {
  title: string;
  description: string;
  thumbnailUrl: string | null | undefined;
  type: "website" | "article";
}): Pick<Metadata, "openGraph" | "twitter"> {
  const image = safeImageUrl(opts.thumbnailUrl);
  return {
    openGraph: {
      title: opts.title,
      description: opts.description,
      siteName: SITE_NAME,
      type: opts.type,
      ...(image && { images: [{ url: image }] }),
    },
    twitter: {
      card: image ? "summary_large_image" : "summary",
      title: opts.title,
      description: opts.description,
      ...(image && { images: [image] }),
    },
  };
}

/** `generateMetadata` for `/c/[id]`. */
export function publicCategoryMetadata(page: PublicCategoryPage): Metadata {
  const title = `${page.category.name} · ${SITE_NAME}`;
  const count = page.analyses.length;
  const description =
    plainTextExcerpt(page.category.description) ||
    (count === 0 ? "A shared ClipAlchemy category." : `${count} video ${count === 1 ? "analysis" : "analyses"} on ClipAlchemy.`);
  const thumbnail = page.analyses.find((a) => safeImageUrl(a.thumbnailUrl))?.thumbnailUrl;
  return {
    title,
    description,
    ...socialMeta({ title, description, thumbnailUrl: thumbnail, type: "website" }),
    // A private category is only visible to its owner; never index the preview.
    ...(page.isOwnerPreview && { robots: { index: false, follow: false } }),
  };
}

/** `generateMetadata` for `/c/[id]/[analysisId]`. */
export function publicAnalysisMetadata(page: PublicAnalysisPage): Metadata {
  const heading = page.analysis.title?.trim() || "Untitled analysis";
  const title = `${heading} · ${page.category.name} · ${SITE_NAME}`;
  const description =
    plainTextExcerpt(page.analysis.output) || `A ${platformLabel(page.analysis.platform)} video analysis on ${SITE_NAME}.`;
  return {
    title,
    description,
    ...socialMeta({ title, description, thumbnailUrl: page.analysis.thumbnailUrl, type: "article" }),
    ...(page.isOwnerPreview && { robots: { index: false, follow: false } }),
  };
}

export const NOT_FOUND_METADATA: Metadata = { title: `Not found · ${SITE_NAME}` };
