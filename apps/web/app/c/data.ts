import { cache } from "react";
import { getPublicAnalysis, getPublicCategory, prisma } from "@clipalchemy/db";
import { auth } from "@/auth";
import { isPlausibleId } from "@/lib/custom-categories";

/**
 * Per-request loaders for the public pages. `cache()` dedupes the query between
 * `generateMetadata` and the page. The viewer (if any) only widens visibility to their OWN
 * private categories (owner preview); everyone else gets `null` for anything not public.
 * A syntactically impossible id is `null` without touching the DB.
 */
async function viewerId(): Promise<string | null> {
  const session = await auth();
  return session?.user?.id ?? null;
}

export const loadPublicCategory = cache(async (id: string) => {
  if (!isPlausibleId(id)) return null;
  return getPublicCategory(prisma, id, await viewerId());
});

export const loadPublicAnalysis = cache(async (categoryId: string, analysisId: string) => {
  if (!isPlausibleId(categoryId) || !isPlausibleId(analysisId)) return null;
  return getPublicAnalysis(prisma, categoryId, analysisId, await viewerId());
});
