"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  createCustomCategory,
  createPromptTemplate,
  deleteCustomCategory,
  deletePromptTemplate,
  prisma,
  setCustomCategoryPublic,
  updateCustomCategory,
  updatePromptTemplate,
} from "@clipalchemy/db";
import { auth } from "@/auth";
import {
  GENERIC_SAVE_ERROR,
  NOT_FOUND_MESSAGE,
  TEMPLATE_NOT_FOUND_MESSAGE,
  customCategoryHref,
  failure,
  idFromForm,
  parseCategoryForm,
  parseTemplateForm,
  publicCategoryHref,
  validationFailure,
  visibilityFromForm,
  type CustomFormState,
} from "@/lib/custom-categories";

/**
 * Server actions for Custom Categories + Prompt Templates (#39) and the public toggle (#40).
 *
 * Every action re-checks the session itself (never trusting the page that rendered the form)
 * and passes `session.user.id` into the owner-scoped db functions: another user's ids simply
 * come back `not_found`. Running an analysis is NOT here: the run form posts to the existing
 * `startAnalysisAction`.
 */

async function requireUserId(returnTo: string): Promise<string> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) redirect(`/signin?callbackUrl=${encodeURIComponent(returnTo)}`);
  return userId;
}

function revalidateCategory(id: string) {
  revalidatePath("/categories");
  revalidatePath(customCategoryHref(id));
  revalidatePath(publicCategoryHref(id));
}

export async function createCustomCategoryAction(
  _prev: CustomFormState,
  formData: FormData,
): Promise<CustomFormState> {
  const userId = await requireUserId("/categories/custom/new");
  const parsed = parseCategoryForm(formData);
  if (!parsed.ok) return validationFailure(parsed);

  let id: string;
  try {
    id = (await createCustomCategory(prisma, userId, parsed.data)).id;
  } catch (cause) {
    console.error("createCustomCategoryAction failed", cause);
    return failure(GENERIC_SAVE_ERROR, parsed.data);
  }
  revalidatePath("/categories");
  // Outside the try/catch: `redirect` works by throwing.
  redirect(customCategoryHref(id));
}

export async function updateCustomCategoryAction(
  _prev: CustomFormState,
  formData: FormData,
): Promise<CustomFormState> {
  const id = idFromForm(formData, "id");
  if (!id) return failure(NOT_FOUND_MESSAGE);
  const userId = await requireUserId(customCategoryHref(id));
  const parsed = parseCategoryForm(formData);
  if (!parsed.ok) return validationFailure(parsed);

  try {
    const result = await updateCustomCategory(prisma, userId, id, parsed.data);
    if (!result.ok) return failure(NOT_FOUND_MESSAGE, parsed.data);
  } catch (cause) {
    console.error("updateCustomCategoryAction failed", cause);
    return failure(GENERIC_SAVE_ERROR, parsed.data);
  }
  revalidateCategory(id);
  return { error: null, fieldErrors: {}, saved: true };
}

export async function deleteCustomCategoryAction(formData: FormData): Promise<void> {
  const id = idFromForm(formData, "id");
  if (!id) redirect("/categories");
  const userId = await requireUserId(customCategoryHref(id));
  // Not-found (already deleted / not yours) lands in the same place as success.
  await deleteCustomCategory(prisma, userId, id);
  revalidateCategory(id);
  redirect("/categories");
}

export async function createPromptTemplateAction(
  _prev: CustomFormState,
  formData: FormData,
): Promise<CustomFormState> {
  const categoryId = idFromForm(formData, "categoryId");
  if (!categoryId) return failure(NOT_FOUND_MESSAGE);
  const userId = await requireUserId(customCategoryHref(categoryId));
  const parsed = parseTemplateForm(formData);
  if (!parsed.ok) return validationFailure(parsed);

  try {
    const result = await createPromptTemplate(prisma, userId, categoryId, parsed.data);
    if (!result.ok) return failure(NOT_FOUND_MESSAGE, parsed.data);
  } catch (cause) {
    console.error("createPromptTemplateAction failed", cause);
    return failure(GENERIC_SAVE_ERROR, parsed.data);
  }
  revalidateCategory(categoryId);
  // `values` omitted on purpose: the add form clears after a successful save.
  return { error: null, fieldErrors: {}, saved: true };
}

export async function updatePromptTemplateAction(
  _prev: CustomFormState,
  formData: FormData,
): Promise<CustomFormState> {
  const categoryId = idFromForm(formData, "categoryId");
  const templateId = idFromForm(formData, "templateId");
  if (!categoryId || !templateId) return failure(TEMPLATE_NOT_FOUND_MESSAGE);
  const userId = await requireUserId(customCategoryHref(categoryId));
  const parsed = parseTemplateForm(formData);
  if (!parsed.ok) return validationFailure(parsed);

  try {
    const result = await updatePromptTemplate(prisma, userId, templateId, parsed.data);
    if (!result.ok) return failure(TEMPLATE_NOT_FOUND_MESSAGE, parsed.data);
  } catch (cause) {
    console.error("updatePromptTemplateAction failed", cause);
    return failure(GENERIC_SAVE_ERROR, parsed.data);
  }
  revalidateCategory(categoryId);
  return { error: null, fieldErrors: {}, values: parsed.data, saved: true };
}

export async function deletePromptTemplateAction(formData: FormData): Promise<void> {
  const categoryId = idFromForm(formData, "categoryId");
  const templateId = idFromForm(formData, "templateId");
  if (!categoryId) redirect("/categories");
  const userId = await requireUserId(customCategoryHref(categoryId));
  if (templateId) await deletePromptTemplate(prisma, userId, templateId);
  revalidateCategory(categoryId);
}

/** Owner-only public/private toggle (#40). */
export async function setCategoryVisibilityAction(formData: FormData): Promise<void> {
  const id = idFromForm(formData, "id");
  const isPublic = visibilityFromForm(formData);
  if (!id || isPublic === null) redirect("/categories");
  const userId = await requireUserId(customCategoryHref(id));
  await setCustomCategoryPublic(prisma, userId, id, isPublic);
  revalidateCategory(id);
}
