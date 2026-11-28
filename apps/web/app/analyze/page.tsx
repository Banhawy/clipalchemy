import { redirect } from "next/navigation";

/** The old minimal form lived here; Categories (`/categories`) replaced it. */
export default function AnalyzePage(): never {
  redirect("/categories");
}
