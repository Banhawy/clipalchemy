import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { SiteHeader } from "@/components/SiteHeader";
import { NEW_CUSTOM_CATEGORY_HREF } from "@/lib/custom-categories";
import "../../../custom-categories.css";
import { CustomCategoryForm } from "../CustomCategoryForm";

export const metadata = { title: "New Custom Category · ClipAlchemy" };
export const dynamic = "force-dynamic";

export default async function NewCustomCategoryPage() {
  const session = await auth();
  if (!session?.user?.id) redirect(`/signin?callbackUrl=${encodeURIComponent(NEW_CUSTOM_CATEGORY_HREF)}`);

  return (
    <>
      <SiteHeader />
      <main className="content-page">
        <section className="cat-form-panel" aria-labelledby="new-heading">
          <p className="kicker">
            <Link href="/categories" className="cat-crumb">
              Categories
            </Link>{" "}
            / New
          </p>
          <h1 id="new-heading">Create a Custom Category</h1>
          <p className="muted">
            Group your own Prompt Templates, then run them on any supported video. You&apos;ll add the
            first template on the next screen.
          </p>
          <CustomCategoryForm mode="create" />
        </section>
      </main>
    </>
  );
}
