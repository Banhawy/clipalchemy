import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import {
  getCustomCategory,
  listCategoryAnalyses,
  listPromptTemplates,
  prisma,
} from "@clipalchemy/db";
import { auth } from "@/auth";
import { SiteHeader } from "@/components/SiteHeader";
import { Thumbnail } from "@/components/Thumbnail";
import {
  deleteCustomCategoryAction,
  deletePromptTemplateAction,
  setCategoryVisibilityAction,
} from "@/app/actions/custom-categories";
import { STATUS_LABEL, analysisDisplayTitle, formatRelativeTime } from "@/lib/analysis-view";
import { SUPPORTED_PLATFORMS, platformLabel } from "@/lib/categories";
import {
  customCategoryHref,
  isPlausibleId,
  publicCategoryHref,
  runFormAvailability,
  runFormFields,
  templateCountLabel,
} from "@/lib/custom-categories";
import "../../../custom-categories.css";
import { CategoryForm } from "../../[slug]/CategoryForm";
import { PUBLIC_EXPOSES, PUBLIC_HIDES } from "@/lib/public-share";
import { ConfirmDelete } from "../ConfirmDelete";
import { CustomCategoryForm } from "../CustomCategoryForm";
import { ShareLink } from "../ShareLink";
import { SubmitButton } from "../FormParts";
import { TemplateForm } from "../TemplateForm";

export const metadata = { title: "Custom Category · ClipAlchemy" };
export const dynamic = "force-dynamic";

export default async function ManageCustomCategoryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // Not a possible id: 404 without touching the DB.
  if (!isPlausibleId(id)) notFound();

  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) redirect(`/signin?callbackUrl=${encodeURIComponent(customCategoryHref(id))}`);

  // Every read is scoped to the signed-in user: someone else's id is indistinguishable from a missing one.
  const [categoryResult, templatesResult, analyses] = await Promise.all([
    getCustomCategory(prisma, userId, id),
    listPromptTemplates(prisma, userId, id),
    listCategoryAnalyses(prisma, userId, id, 10),
  ]);
  if (!categoryResult.ok || !templatesResult.ok) notFound();
  const category = categoryResult.value;
  const templates = templatesResult.value;
  const availability = runFormAvailability(templates);
  const now = Date.now();

  return (
    <>
      <SiteHeader />
      <main className="content-page">
        <div className="cc-page">
          <header className="cc-head">
            <p className="kicker">
              <Link href="/categories" className="cat-crumb">
                Categories
              </Link>{" "}
              / Custom
            </p>
            <h1>
              {category.name} {category.isPublic ? <span className="badge">Public</span> : null}
            </h1>
            {category.description ? <p className="muted">{category.description}</p> : null}
          </header>

          <section className="cc-panel" aria-labelledby="run-heading">
            <h2 id="run-heading">Run an analysis</h2>
            <p className="muted">
              Paste a public video link and pick which Prompt Template to run. Results use the standard
              custom format; the template only changes the prompt.
            </p>
            {availability.reason ? <p className="cc-note">{availability.reason}</p> : null}
            <CategoryForm
              analysisType="custom"
              returnTo={customCategoryHref(category.id)}
              signedIn
              platforms={SUPPORTED_PLATFORMS.map((p) => p.label)}
              extraFields={runFormFields(category.id)}
              disabled={!availability.canRun}
            >
              <label htmlFor="run-template" className="cat-label">
                Prompt Template
              </label>
              <select
                id="run-template"
                name="promptTemplateId"
                className="text-input"
                required
                disabled={!availability.canRun}
                defaultValue={templates[0]?.id}
              >
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </CategoryForm>
          </section>

          <section className="cc-panel" aria-labelledby="templates-heading">
            <h2 id="templates-heading">Prompt Templates</h2>
            <p className="muted">{templateCountLabel(templates.length)}</p>
            {templates.length > 0 ? (
              <ul className="cc-template-list">
                {templates.map((t) => (
                  <li key={t.id}>
                    <details className="cc-template">
                      <summary>
                        <span className="cc-template-name">{t.name}</span>
                        <span className="cc-template-preview">{t.prompt}</span>
                      </summary>
                      <TemplateForm categoryId={category.id} template={{ id: t.id, name: t.name, prompt: t.prompt }} />
                      <div className="cc-template-delete">
                        <ConfirmDelete
                          action={deletePromptTemplateAction}
                          fields={{ categoryId: category.id, templateId: t.id }}
                          triggerLabel="Delete template"
                          warning={`Delete “${t.name}”? Past analyses that used it are kept.`}
                          confirmLabel="Yes, delete template"
                        />
                      </div>
                    </details>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">No Prompt Templates yet.</p>
            )}

            <details className="cc-template cc-add" open={templates.length === 0}>
              <summary>
                <span className="cc-template-name">＋ Add a Prompt Template</span>
              </summary>
              <TemplateForm categoryId={category.id} />
            </details>
          </section>

          <section className="cc-panel" aria-labelledby="recent-heading">
            <h2 id="recent-heading">Recent analyses</h2>
            {analyses.length === 0 ? (
              <p className="muted">Nothing here yet. Run your first analysis above.</p>
            ) : (
              <ul className="analysis-list">
                {analyses.map((a) => (
                  <li key={a.id}>
                    <Link href={`/analyses/${a.id}`} className="history-row">
                      <Thumbnail url={a.thumbnailUrl} alt="" className="history-thumb" sizes="96px" />
                      <span className="history-body">
                        <span className="analysis-title">{analysisDisplayTitle(a)}</span>
                        <span className="history-meta">
                          <span className="muted">{platformLabel(a.platform)}</span>
                          <span className="muted">
                            <time dateTime={a.createdAt}>{formatRelativeTime(a.createdAt, now)}</time>
                          </span>
                        </span>
                      </span>
                      <span className={`badge badge-${a.status}`}>{STATUS_LABEL[a.status]}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="cc-panel" aria-labelledby="sharing-heading">
            <h2 id="sharing-heading">Sharing</h2>
            <div className="cc-visibility">
              <p>
                This category is currently{" "}
                <strong>{category.isPublic ? "public" : "private"}</strong>.{" "}
                {category.isPublic
                  ? "Anyone with the link can view it, no sign-in needed."
                  : "Only you can see it."}
              </p>
              <div>
                <p className="cat-label">What becomes visible when it&apos;s public</p>
                <ul>
                  {PUBLIC_EXPOSES.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="cat-label">What always stays private</p>
                <ul>
                  {PUBLIC_HIDES.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
              <form action={setCategoryVisibilityAction}>
                <input type="hidden" name="id" value={category.id} />
                <input type="hidden" name="isPublic" value={category.isPublic ? "false" : "true"} />
                <SubmitButton
                  label={category.isPublic ? "Make private" : "Make public"}
                  pendingLabel="Updating…"
                  variant={category.isPublic ? "plain" : "primary"}
                />
              </form>
            </div>
            <ShareLink path={publicCategoryHref(category.id)} />
            {!category.isPublic ? (
              <p className="cat-hint">
                The link only works for you until you make the category public (others see a 404).
              </p>
            ) : null}
          </section>

          <section className="cc-panel" aria-labelledby="details-heading">
            <h2 id="details-heading">Category details</h2>
            <CustomCategoryForm
              mode="edit"
              categoryId={category.id}
              initialName={category.name}
              initialDescription={category.description}
            />
          </section>

          <section className="cc-panel cc-danger" aria-labelledby="danger-heading">
            <h2 id="danger-heading">Delete this category</h2>
            <p className="muted">
              Deletes the category and all of its Prompt Templates. Analyses you already ran are kept in{" "}
              <Link href="/analyses" className="cc-link">
                My analyses
              </Link>
              .
            </p>
            <ConfirmDelete
              action={deleteCustomCategoryAction}
              fields={{ id: category.id }}
              triggerLabel="Delete category"
              warning={`Delete “${category.name}” and its ${templateCountLabel(templates.length)}? This can't be undone.`}
              confirmLabel="Yes, delete category"
            />
          </section>
        </div>
      </main>
    </>
  );
}
