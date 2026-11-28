import { describe, expect, it } from "vitest";
import {
  analysisDisplayTitle,
  describeStartError,
  formatRelativeTime,
  ingredientRows,
  isNextImageHost,
  safeImageUrl,
  statusAnnouncement,
  statusSteps,
} from "./analysis-view";

const states = (s: Parameters<typeof statusSteps>[0]) => statusSteps(s).map((x) => x.state);

describe("statusSteps", () => {
  it("walks pending → processing → complete", () => {
    expect(states("pending")).toEqual(["current", "upcoming", "upcoming"]);
    expect(states("processing")).toEqual(["done", "current", "upcoming"]);
    expect(states("complete")).toEqual(["done", "done", "done"]);
  });

  it("marks the Analyzing step failed on failure", () => {
    expect(states("failed")).toEqual(["done", "failed", "upcoming"]);
  });

  it("always yields the three labelled steps", () => {
    expect(statusSteps("pending").map((s) => s.key)).toEqual(["pending", "processing", "complete"]);
    expect(statusSteps("pending").map((s) => s.label)).toEqual(["Queued", "Analyzing", "Ready"]);
  });

  it("has an announcement for every status", () => {
    for (const s of ["pending", "processing", "complete", "failed"] as const) {
      expect(statusAnnouncement(s).length).toBeGreaterThan(0);
    }
  });
});

describe("analysisDisplayTitle", () => {
  it("prefers the title", () => {
    expect(analysisDisplayTitle({ title: "  Pasta ", status: "complete" })).toBe("Pasta");
  });
  it("falls back by status", () => {
    expect(analysisDisplayTitle({ title: null, status: "complete" })).toBe("Untitled");
    expect(analysisDisplayTitle({ title: "", status: "complete" })).toBe("Untitled");
    expect(analysisDisplayTitle({ title: null, status: "pending" })).toBe("Queued…");
    expect(analysisDisplayTitle({ title: null, status: "processing" })).toBe("Analyzing…");
    expect(analysisDisplayTitle({ title: null, status: "failed" })).toBe("Analysis failed");
  });
});

describe("ingredientRows", () => {
  it("handles null / undefined / non-arrays", () => {
    expect(ingredientRows(null)).toEqual([]);
    expect(ingredientRows(undefined)).toEqual([]);
    expect(ingredientRows("nope" as never)).toEqual([]);
    expect(ingredientRows([])).toEqual([]);
  });

  it("trims cells and keeps empty quantity/unit as empty strings", () => {
    expect(
      ingredientRows([
        { name: " Pasta ", quantity: "200", unit: " g " },
        { name: "Salt", quantity: "", unit: "" },
      ]),
    ).toEqual([
      { name: "Pasta", quantity: "200", unit: "g" },
      { name: "Salt", quantity: "", unit: "" },
    ]);
  });

  it("drops rows without a name and tolerates partial rows", () => {
    expect(
      ingredientRows([{ name: "  " }, { quantity: "1" }, null as never, { name: "Egg" }]),
    ).toEqual([{ name: "Egg", quantity: "", unit: "" }]);
  });
});

describe("thumbnail helpers", () => {
  it("recognises Vercel Blob public hosts only", () => {
    expect(isNextImageHost("https://abc123.public.blob.vercel-storage.com/t/x.jpg")).toBe(true);
    expect(isNextImageHost("http://abc123.public.blob.vercel-storage.com/x.jpg")).toBe(false);
    expect(isNextImageHost("https://evil.com/.public.blob.vercel-storage.com")).toBe(false);
    expect(isNextImageHost("https://public.blob.vercel-storage.com.evil.com/x")).toBe(false);
    expect(isNextImageHost(null)).toBe(false);
    expect(isNextImageHost("nonsense")).toBe(false);
  });

  it("safeImageUrl allows http(s) only", () => {
    expect(safeImageUrl("https://cdn.example.com/a.jpg")).toBe("https://cdn.example.com/a.jpg");
    expect(safeImageUrl("javascript:alert(1)")).toBeNull();
    expect(safeImageUrl("data:image/png;base64,AAAA")).toBeNull();
    expect(safeImageUrl("")).toBeNull();
    expect(safeImageUrl(undefined)).toBeNull();
  });
});

describe("formatRelativeTime", () => {
  const now = Date.parse("2026-11-21T12:00:00Z");
  const ago = (ms: number) => new Date(now - ms).toISOString();

  it("formats across ranges", () => {
    expect(formatRelativeTime(ago(3_000), now)).toBe("just now");
    expect(formatRelativeTime(ago(30_000), now)).toBe("30 seconds ago");
    expect(formatRelativeTime(ago(5 * 60_000), now)).toBe("5 minutes ago");
    expect(formatRelativeTime(ago(3 * 3_600_000), now)).toBe("3 hours ago");
    expect(formatRelativeTime(ago(86_400_000), now)).toBe("yesterday");
    expect(formatRelativeTime(ago(3 * 86_400_000), now)).toBe("3 days ago");
    expect(formatRelativeTime(ago(14 * 86_400_000), now)).toBe("2 weeks ago");
    expect(formatRelativeTime(ago(100 * 86_400_000), now)).toBe("3 months ago");
    expect(formatRelativeTime(ago(800 * 86_400_000), now)).toBe("2 years ago");
  });

  it("treats future / unparsable dates safely", () => {
    expect(formatRelativeTime(new Date(now + 60_000).toISOString(), now)).toBe("just now");
    expect(formatRelativeTime("not a date", now)).toBe("");
  });
});

describe("describeStartError", () => {
  it("links out-of-credits errors to pricing", () => {
    const v = describeStartError("out_of_credits", "No credits left.");
    expect(v.message).toBe("No credits left.");
    expect(v.action).toEqual({ href: "/pricing", label: "See pricing" });
  });

  it("falls back to a default out-of-credits message", () => {
    expect(describeStartError("out_of_credits", "").message).toMatch(/credits/i);
  });

  it("keeps server messages for other codes, without an action", () => {
    expect(describeStartError("unsupported_platform", "Nope.")).toEqual({ message: "Nope." });
    expect(describeStartError(undefined, "Boom")).toEqual({ message: "Boom" });
  });

  it("offers a way out for DIY and missing users", () => {
    expect(describeStartError("diy_unavailable", "Soon").action?.href).toBe("/categories");
    expect(describeStartError("user_not_found", "Gone").action?.href).toBe("/signin");
  });
});
