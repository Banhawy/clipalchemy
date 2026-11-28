/**
 * Pure view-model helpers for the Categories / result / history UI. No React, no Next, no
 * network: everything here is unit-tested in `analysis-view.test.ts`.
 */
import type { AnalysisStatus } from "@clipalchemy/contract";
import type { AnalysisIngredientView } from "@clipalchemy/db";
import type { StartAnalysisErrorCode } from "./start-analysis";

// --- status ------------------------------------------------------------

export const STATUS_LABEL: Record<AnalysisStatus, string> = {
  pending: "Queued",
  processing: "Analyzing",
  complete: "Complete",
  failed: "Failed",
};

export type StepState = "done" | "current" | "upcoming" | "failed";

export interface StatusStep {
  key: "pending" | "processing" | "complete";
  label: string;
  state: StepState;
}

const STEP_ORDER = ["pending", "processing", "complete"] as const;
const STEP_LABEL = { pending: "Queued", processing: "Analyzing", complete: "Ready" } as const;

/**
 * The three-step stepper (pending → processing → complete) for a status.
 * `failed` keeps the first step done and marks the Analyzing step failed (the web tier does
 * not know exactly where the worker gave up; the failure reason carries the detail).
 */
export function statusSteps(status: AnalysisStatus): StatusStep[] {
  const activeIndex = status === "failed" ? 1 : STEP_ORDER.indexOf(status);
  return STEP_ORDER.map((key, i) => {
    let state: StepState;
    if (status === "complete") state = "done";
    else if (status === "failed") state = i < activeIndex ? "done" : i === activeIndex ? "failed" : "upcoming";
    else state = i < activeIndex ? "done" : i === activeIndex ? "current" : "upcoming";
    return { key, label: STEP_LABEL[key], state };
  });
}

/** Assistive-technology announcement for a status change (rendered in an aria-live region). */
export function statusAnnouncement(status: AnalysisStatus): string {
  switch (status) {
    case "pending":
      return "Your analysis is queued.";
    case "processing":
      return "Analyzing your video.";
    case "complete":
      return "Your analysis is ready.";
    case "failed":
      return "Your analysis failed.";
  }
}

/** Title to show in lists: real title, else "Untitled" once complete, else the status. */
export function analysisDisplayTitle(a: { title: string | null; status: AnalysisStatus }): string {
  const title = a.title?.trim();
  if (title) return title;
  if (a.status === "complete") return "Untitled";
  if (a.status === "failed") return "Analysis failed";
  return a.status === "processing" ? "Analyzing…" : "Queued…";
}

// --- ingredients -------------------------------------------------------

export interface IngredientRow {
  name: string;
  quantity: string;
  unit: string;
}

/**
 * Ingredients for the table: tolerates null/undefined/malformed, trims cells, drops rows
 * with no name. Empty quantity/unit stay empty strings (the table renders an em dash).
 */
export function ingredientRows(
  ingredients: readonly Partial<AnalysisIngredientView>[] | null | undefined,
): IngredientRow[] {
  if (!Array.isArray(ingredients)) return [];
  const rows: IngredientRow[] = [];
  for (const item of ingredients) {
    if (typeof item !== "object" || item === null) continue;
    const name = typeof item.name === "string" ? item.name.trim() : "";
    if (!name) continue;
    rows.push({
      name,
      quantity: typeof item.quantity === "string" ? item.quantity.trim() : "",
      unit: typeof item.unit === "string" ? item.unit.trim() : "",
    });
  }
  return rows;
}

// --- thumbnails ---------------------------------------------------------

/** Hosts configured in `next.config.ts` `images.remotePatterns` (Vercel Blob public stores). */
const BLOB_HOST_SUFFIX = ".public.blob.vercel-storage.com";

/** True when `next/image` may load this URL (https + a Vercel Blob host); else use `<img>`. */
export function isNextImageHost(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname.toLowerCase().endsWith(BLOB_HOST_SUFFIX);
  } catch {
    return false;
  }
}

/** Only http(s) thumbnails are ever rendered (blocks `javascript:` / `data:` URLs). */
export function safeImageUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

// --- dates ---------------------------------------------------------------

const UNITS: [limit: number, divisor: number, unit: Intl.RelativeTimeFormatUnit][] = [
  [60, 1, "second"],
  [3_600, 60, "minute"],
  [86_400, 3_600, "hour"],
  [604_800, 86_400, "day"],
  [2_629_800, 604_800, "week"],
  [31_557_600, 2_629_800, "month"],
];

/** "just now", "5 minutes ago", "2 days ago"… Falls back to "" for an unparsable date. */
export function formatRelativeTime(iso: string, now: number = Date.now()): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "";
  const seconds = Math.round((now - then) / 1000);
  if (seconds < 10) return "just now";
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  for (const [limit, divisor, unit] of UNITS) {
    if (seconds < limit) return rtf.format(-Math.floor(seconds / divisor), unit);
  }
  return rtf.format(-Math.floor(seconds / 31_557_600), "year");
}

// --- start-analysis errors -------------------------------------------------

export interface StartErrorView {
  message: string;
  /** Optional follow-up link rendered under the message. */
  action?: { href: string; label: string };
}

export const PRICING_HREF = "/pricing";

/** Maps a server-action error to what the form shows. Unknown codes keep the server message. */
export function describeStartError(
  code: StartAnalysisErrorCode | undefined,
  message: string,
): StartErrorView {
  switch (code) {
    case "out_of_credits":
      return {
        message: message || "You're out of credits.",
        action: { href: PRICING_HREF, label: "See pricing" },
      };
    case "diy_unavailable":
      return { message, action: { href: "/categories", label: "Pick another category" } };
    case "user_not_found":
      return { message, action: { href: "/signin", label: "Sign in again" } };
    default:
      return { message };
  }
}
