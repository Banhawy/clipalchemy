import { redirect } from "next/navigation";

/** `/categories/custom` has no page of its own: Custom Categories are listed on `/categories`. */
export default function CustomIndexPage() {
  redirect("/categories");
}
