import { describe, expect, it } from "vitest";
import type { PublicAnalysisPage, PublicCategoryPage } from "@clipalchemy/db";
import {
  PUBLIC_EXPOSES,
  PUBLIC_HIDES,
  absoluteShareUrl,
  formatPublicDate,
  plainTextExcerpt,
  publicAnalysisMetadata,
  publicCategoryMetadata,
} from "./public-share";

const card = (over = {}) => ({
  id: "a1",
  title: "Leg day",
  thumbnailUrl: "https://example.com/t.jpg",
  platform: "youtube",
  completedAt: "2026-01-02T00:01:00.000Z",
  ...over,
});

const categoryPage = (over: Partial<PublicCategoryPage> = {}): PublicCategoryPage => ({
  category: { id: "c1", name: "Gym", description: "Workout routines" },
  analyses: [card()],
  isOwnerPreview: false,
  ...over,
});

const analysisPage = (over: Partial<PublicAnalysisPage["analysis"]> = {}, preview = false): PublicAnalysisPage => ({
  category: { id: "c1", name: "Gym" },
  analysis: {
    id: "a1",
    title: "Leg day",
    output: "# Leg day\n\n**Squats**: 5x5 with [form tips](https://x.y).",
    thumbnailUrl: "https://example.com/t.jpg",
    ingredients: null,
    transcriptEnglish: null,
    transcriptOtherLanguage: null,
    platform: "youtube",
    sourceUrl: "https://youtu.be/x",
    completedAt: "2026-01-02T00:01:00.000Z",
    ...over,
  },
  isOwnerPreview: preview,
});

describe("plainTextExcerpt", () => {
  it("strips markdown and collapses whitespace", () => {
    expect(plainTextExcerpt("# Title\n\n- **bold** and _it_\n- [link](https://a.b)\n\n```js\ncode()\n```")).toBe(
      "Title bold and it link",
    );
  });
  it("truncates with an ellipsis within the limit", () => {
    const out = plainTextExcerpt("word ".repeat(100), 20);
    expect(out.length).toBeLessThanOrEqual(20);
    expect(out.endsWith("…")).toBe(true);
  });
  it("handles empty input", () => {
    expect(plainTextExcerpt(null)).toBe("");
    expect(plainTextExcerpt("")).toBe("");
  });
});

describe("formatPublicDate / absoluteShareUrl", () => {
  it("formats in UTC and tolerates junk", () => {
    expect(formatPublicDate("2026-03-03T23:59:00.000Z")).toBe("Mar 3, 2026");
    expect(formatPublicDate(null)).toBe("");
    expect(formatPublicDate("nope")).toBe("");
  });
  it("builds absolute URLs, falling back to the path", () => {
    expect(absoluteShareUrl("https://clipalchemy.app/", "/c/x")).toBe("https://clipalchemy.app/c/x");
    expect(absoluteShareUrl("", "/c/x")).toBe("/c/x");
    expect(absoluteShareUrl(null, "/c/x")).toBe("/c/x");
  });
});

describe("publicCategoryMetadata", () => {
  it("title, description and Open Graph with the first thumbnail", () => {
    const m = publicCategoryMetadata(categoryPage());
    expect(m.title).toBe("Gym · ClipAlchemy");
    expect(m.description).toBe("Workout routines");
    expect(m.openGraph).toMatchObject({ title: "Gym · ClipAlchemy", images: [{ url: "https://example.com/t.jpg" }] });
    expect(m.twitter).toMatchObject({ card: "summary_large_image" });
    expect(m).not.toHaveProperty("robots");
  });

  it("omits images when no analysis has a safe thumbnail", () => {
    const m = publicCategoryMetadata(
      categoryPage({ analyses: [card({ thumbnailUrl: null }), card({ thumbnailUrl: "javascript:alert(1)" })] }),
    );
    expect(m.openGraph).not.toHaveProperty("images");
    expect(m.twitter).toMatchObject({ card: "summary" });
  });

  it("falls back to a count description and noindexes an owner preview", () => {
    const m = publicCategoryMetadata(
      categoryPage({ category: { id: "c1", name: "Gym", description: null }, isOwnerPreview: true }),
    );
    expect(m.description).toBe("1 video analysis on ClipAlchemy.");
    expect(m.robots).toEqual({ index: false, follow: false });
  });
});

describe("publicAnalysisMetadata", () => {
  it("uses the analysis title, an output excerpt and its thumbnail", () => {
    const m = publicAnalysisMetadata(analysisPage());
    expect(m.title).toBe("Leg day · Gym · ClipAlchemy");
    expect(m.description).toBe("Leg day Squats: 5x5 with form tips.");
    expect(m.openGraph).toMatchObject({ type: "article", images: [{ url: "https://example.com/t.jpg" }] });
  });

  it("copes with a missing title / output / thumbnail", () => {
    const m = publicAnalysisMetadata(analysisPage({ title: null, output: null, thumbnailUrl: null }));
    expect(m.title).toBe("Untitled analysis · Gym · ClipAlchemy");
    expect(m.description).toBe("A YouTube video analysis on ClipAlchemy.");
    expect(m.openGraph).not.toHaveProperty("images");
  });

  it("noindexes an owner preview only", () => {
    expect(publicAnalysisMetadata(analysisPage({}, true)).robots).toEqual({ index: false, follow: false });
    expect(publicAnalysisMetadata(analysisPage())).not.toHaveProperty("robots");
  });
});

describe("sharing copy", () => {
  it("states that prompts and the owner's identity stay hidden", () => {
    const hides = PUBLIC_HIDES.join(" ").toLowerCase();
    expect(hides).toContain("prompt");
    expect(hides).toMatch(/email/);
    expect(PUBLIC_EXPOSES.join(" ").toLowerCase()).toContain("completed");
  });
});
