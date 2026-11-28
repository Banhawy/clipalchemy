/**
 * The built-in Categories (CONTEXT.md: **Category** = user-facing grouping, **Analysis Type**
 * = the technical `type` sent to the Video Processor). One typed const drives the
 * Categories page, the `/categories/[slug]` route, "try again" links and type labels.
 *
 * Slice #39 adds the user's Custom Categories next to these; every Custom Category
 * collapses to the `custom` Analysis Type (see `analysisTypeLabel`).
 */
import type { AnalysisType, Platform } from "@clipalchemy/contract";

export interface BuiltInCategory {
  /** URL segment: `/categories/<slug>`. */
  slug: string;
  title: string;
  description: string;
  /** The technical `type` this Category maps to (1:1 for built-ins). */
  analysisType: Exclude<AnalysisType, "custom">;
  /** `false` = shown as "Coming Soon": not submittable, not linked. */
  available: boolean;
  /** Decorative; rendered with aria-hidden. */
  emoji: string;
}

export const BUILT_IN_CATEGORIES = [
  {
    slug: "cooking",
    title: "Cooking",
    description: "Turn a recipe video into ingredients, steps and a clean write-up you can cook from.",
    analysisType: "cooking",
    available: true,
    emoji: "🍳",
  },
  {
    slug: "face-masks",
    title: "Face Masks",
    description: "Capture the ingredients, benefits and how to apply a DIY face mask from a video.",
    analysisType: "face-masks",
    available: true,
    emoji: "🧖",
  },
  {
    slug: "diy",
    title: "DIY",
    description: "Step-by-step guides for build-it-yourself projects.",
    analysisType: "diy",
    available: false,
    emoji: "🛠️",
  },
] as const satisfies readonly BuiltInCategory[];

export function getBuiltInCategory(slug: string): BuiltInCategory | undefined {
  return BUILT_IN_CATEGORIES.find((c) => c.slug === slug);
}

/** Only categories that can actually start an Analysis. */
export function getSubmittableCategory(slug: string): BuiltInCategory | undefined {
  const category = getBuiltInCategory(slug);
  return category?.available ? category : undefined;
}

/** Where "Try again" should go for an Analysis of this type (`custom` → the Categories page). */
export function categoryHrefForType(type: string): string {
  const category = BUILT_IN_CATEGORIES.find((c) => c.analysisType === type && c.available);
  return category ? `/categories/${category.slug}` : "/categories";
}

const TYPE_LABELS: Record<string, string> = {
  cooking: "Cooking",
  "face-masks": "Face Masks",
  diy: "DIY",
  custom: "Custom",
};

/** Human label for an Analysis Type (unknown values are shown as-is). */
export function analysisTypeLabel(type: string): string {
  return TYPE_LABELS[type] ?? type;
}

/** Platforms the Video Processor can scrape, in display order. */
export const SUPPORTED_PLATFORMS: readonly { id: Platform; label: string }[] = [
  { id: "instagram", label: "Instagram" },
  { id: "facebook", label: "Facebook" },
  { id: "youtube", label: "YouTube" },
  { id: "tiktok", label: "TikTok" },
];

export function platformLabel(platform: string): string {
  return SUPPORTED_PLATFORMS.find((p) => p.id === platform)?.label ?? platform;
}
