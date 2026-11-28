import Link from "next/link";
import { notFound } from "next/navigation";
import { auth } from "@/auth";
import { SiteHeader } from "@/components/SiteHeader";
import { SUPPORTED_PLATFORMS, getBuiltInCategory } from "@/lib/categories";
import { CategoryForm } from "./CategoryForm";

type Params = Promise<{ slug: string }>;

export async function generateMetadata({ params }: { params: Params }) {
  const { slug } = await params;
  const category = getBuiltInCategory(slug);
  return { title: category ? `${category.title} · ClipAlchemy` : "Category · ClipAlchemy" };
}

export default async function CategoryPage({ params }: { params: Params }) {
  const { slug } = await params;
  const category = getBuiltInCategory(slug);
  if (!category) notFound();

  if (!category.available) {
    return (
      <>
        <SiteHeader />
        <main className="content-page">
          <section className="cat-form-panel" aria-labelledby="cat-heading">
            <p className="kicker">Category</p>
            <h1 id="cat-heading">
              {category.title} <span className="badge badge-soon">Coming Soon</span>
            </h1>
            <p className="muted">
              {category.title} isn&apos;t available yet. Pick another category in the meantime.
            </p>
            <Link href="/categories" className="btn btn-primary cat-back">
              Browse categories
            </Link>
          </section>
        </main>
      </>
    );
  }

  const session = await auth();
  return (
    <>
      <SiteHeader />
      <main className="content-page">
        <section className="cat-form-panel" aria-labelledby="cat-heading">
          <p className="kicker">
            <Link href="/categories" className="cat-crumb">
              Categories
            </Link>{" "}
            / {category.title}
          </p>
          <h1 id="cat-heading">
            <span aria-hidden="true">{category.emoji} </span>
            {category.title}
          </h1>
          <p className="muted">{category.description}</p>
          <CategoryForm
            analysisType={category.analysisType}
            returnTo={`/categories/${category.slug}`}
            signedIn={Boolean(session?.user)}
            platforms={SUPPORTED_PLATFORMS.map((p) => p.label)}
          />
        </section>
      </main>
    </>
  );
}
