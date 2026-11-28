/** Turns the `/analyze` form into the raw object `startAnalysis` validates (no trust, no throwing). */
export function formDataToStartInput(formData: FormData): Record<string, unknown> {
  const get = (key: string): string | undefined => {
    const value = formData.get(key);
    return typeof value === "string" ? value : undefined;
  };
  return {
    url: get("url"),
    type: get("type"),
    customCategoryId: get("customCategoryId"),
    promptTemplateId: get("promptTemplateId"),
  };
}

/**
 * Where to send the user back to after signing in: the hidden `returnTo` field of the
 * category form, restricted to same-origin relative paths (open-redirect safe).
 */
export function returnToFromForm(formData: FormData, fallback = "/categories"): string {
  const value = formData.get("returnTo");
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\")
  ) {
    return fallback;
  }
  return value;
}
