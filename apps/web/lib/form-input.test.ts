import { describe, expect, it } from "vitest";
import { formDataToStartInput, returnToFromForm } from "./form-input";

describe("formDataToStartInput", () => {
  it("extracts string fields and maps missing ones to undefined", () => {
    const fd = new FormData();
    fd.set("url", "https://youtu.be/x");
    fd.set("type", "cooking");
    expect(formDataToStartInput(fd)).toEqual({
      url: "https://youtu.be/x",
      type: "cooking",
      customCategoryId: undefined,
      promptTemplateId: undefined,
    });
  });

  it("ignores File values and unknown fields", () => {
    const fd = new FormData();
    fd.set("url", new File(["x"], "x.txt"));
    fd.set("admin", "true");
    expect(formDataToStartInput(fd)).not.toHaveProperty("admin");
    expect(formDataToStartInput(fd).url).toBeUndefined();
  });
});

describe("returnToFromForm", () => {
  const form = (v?: string) => {
    const fd = new FormData();
    if (v !== undefined) fd.set("returnTo", v);
    return fd;
  };

  it("keeps same-origin relative paths", () => {
    expect(returnToFromForm(form("/categories/cooking"))).toBe("/categories/cooking");
  });

  it("falls back for missing, absolute, protocol-relative and backslash targets", () => {
    expect(returnToFromForm(form())).toBe("/categories");
    expect(returnToFromForm(form("https://evil.com"))).toBe("/categories");
    expect(returnToFromForm(form("//evil.com"))).toBe("/categories");
    expect(returnToFromForm(form("/\\evil.com"))).toBe("/categories");
  });
});
