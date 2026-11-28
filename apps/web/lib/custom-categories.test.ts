import { describe, expect, it } from "vitest";
import {
  customCategoryHref,
  failure,
  idFromForm,
  isPlausibleId,
  issuesToFieldErrors,
  parseCategoryForm,
  parseTemplateForm,
  publicAnalysisHref,
  publicCategoryHref,
  runFormAvailability,
  runFormFields,
  templateCountLabel,
  transcriptSections,
  validationFailure,
  visibilityFromForm,
} from "./custom-categories";

const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
};

describe("parseCategoryForm", () => {
  it("parses and trims valid input; blank description becomes absent", () => {
    const r = parseCategoryForm(form({ name: "  Gym  ", description: "  " }));
    expect(r).toEqual({ ok: true, data: { name: "Gym", description: undefined } });
  });

  it("maps issues to per-field errors and echoes the submitted values", () => {
    const r = parseCategoryForm(form({ name: "   ", description: "x".repeat(501) }));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.fieldErrors.name).toBe("Enter a name.");
      expect(r.fieldErrors.description).toMatch(/500/);
      expect(r.values).toEqual({ name: "   ", description: "x".repeat(501) });
    }
  });

  it("treats a missing field as empty", () => {
    const r = parseCategoryForm(new FormData());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.fieldErrors.name).toBe("Enter a name.");
  });

  it("ignores File values", () => {
    const fd = new FormData();
    fd.set("name", new File(["x"], "x.txt"));
    expect(parseCategoryForm(fd).ok).toBe(false);
  });
});

describe("parseTemplateForm", () => {
  it("accepts name + prompt", () => {
    expect(parseTemplateForm(form({ name: "Recap", prompt: " Summarise " }))).toEqual({
      ok: true,
      data: { name: "Recap", prompt: "Summarise" },
    });
  });

  it("reports name and prompt errors separately", () => {
    const r = parseTemplateForm(form({ name: "", prompt: "p".repeat(4001) }));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.fieldErrors.name).toBe("Enter a name.");
      expect(r.fieldErrors.prompt).toMatch(/4000/);
    }
  });

  it("rejects a blank prompt", () => {
    const r = parseTemplateForm(form({ name: "n", prompt: "   " }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.fieldErrors.prompt).toBe("Enter a prompt.");
  });
});

describe("issuesToFieldErrors", () => {
  it("keeps the first message per known field and drops unknown paths", () => {
    expect(
      issuesToFieldErrors([
        { path: ["name"], message: "a" },
        { path: ["name"], message: "b" },
        { path: ["other"], message: "c" },
        { path: [], message: "d" },
      ]),
    ).toEqual({ name: "a" });
  });
});

describe("form states", () => {
  it("validationFailure carries field errors + values; failure carries a form-level error", () => {
    expect(validationFailure({ fieldErrors: { name: "x" }, values: { name: "" } })).toEqual({
      error: null,
      fieldErrors: { name: "x" },
      values: { name: "" },
    });
    expect(failure("nope")).toEqual({ error: "nope", fieldErrors: {} });
  });
});

describe("ids and visibility fields", () => {
  it("accepts cuid-shaped ids only", () => {
    expect(isPlausibleId("cm1abcdefghijklmnopqrstuv")).toBe(true);
    for (const bad of ["", "does-not-exist", "../etc", "C123", "c" + "x".repeat(40), undefined, 5]) {
      expect(isPlausibleId(bad)).toBe(false);
    }
  });

  it("idFromForm trims and validates", () => {
    expect(idFromForm(form({ id: " cm1abcdefghijklmnopqrstuv " }), "id")).toBe("cm1abcdefghijklmnopqrstuv");
    expect(idFromForm(form({ id: "nope" }), "id")).toBeNull();
    expect(idFromForm(new FormData(), "id")).toBeNull();
  });

  it("visibilityFromForm accepts only 'true' / 'false'", () => {
    expect(visibilityFromForm(form({ isPublic: "true" }))).toBe(true);
    expect(visibilityFromForm(form({ isPublic: "false" }))).toBe(false);
    expect(visibilityFromForm(form({ isPublic: "yes" }))).toBeNull();
    expect(visibilityFromForm(new FormData())).toBeNull();
  });
});

describe("run form", () => {
  it("cannot run without a Prompt Template, and says why", () => {
    expect(runFormAvailability([])).toMatchObject({ canRun: false, reason: expect.stringMatching(/Prompt Template/) });
    expect(runFormAvailability([{ id: "t", name: "n" }])).toEqual({ canRun: true, reason: null });
  });

  it("always submits type=custom with the category id (every Custom Category collapses to `custom`)", () => {
    expect(runFormFields("cm1")).toEqual({ type: "custom", customCategoryId: "cm1" });
  });
});

describe("hrefs and labels", () => {
  it("builds routes", () => {
    expect(customCategoryHref("a")).toBe("/categories/custom/a");
    expect(publicCategoryHref("a")).toBe("/c/a");
    expect(publicAnalysisHref("a", "b")).toBe("/c/a/b");
  });

  it("pluralises the template count", () => {
    expect(templateCountLabel(0)).toBe("0 Prompt Templates");
    expect(templateCountLabel(1)).toBe("1 Prompt Template");
    expect(templateCountLabel(2)).toBe("2 Prompt Templates");
  });
});

describe("transcriptSections (transcript render path)", () => {
  it("renders nothing without transcripts", () => {
    expect(transcriptSections({})).toEqual([]);
    expect(transcriptSections({ transcriptEnglish: null, transcriptOtherLanguage: null })).toEqual([]);
    expect(transcriptSections({ transcriptEnglish: "  ", transcriptOtherLanguage: "" })).toEqual([]);
  });

  it("renders English only", () => {
    expect(transcriptSections({ transcriptEnglish: "Hello", transcriptOtherLanguage: null })).toEqual([
      { key: "english", label: "Transcript (English)", text: "Hello" },
    ]);
  });

  it("renders English then the original language when both are present", () => {
    const s = transcriptSections({ transcriptEnglish: "Hello", transcriptOtherLanguage: "Hola" });
    expect(s.map((x) => x.key)).toEqual(["english", "original"]);
    expect(s[1]).toMatchObject({ label: "Transcript (original language)", text: "Hola" });
  });

  it("renders the original language alone when English is missing", () => {
    expect(transcriptSections({ transcriptOtherLanguage: "Hola" }).map((x) => x.key)).toEqual(["original"]);
  });
});
