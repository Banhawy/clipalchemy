"use server";

import { redirect } from "next/navigation";
import { prisma } from "@clipalchemy/db";
import { auth } from "@/auth";
import { formDataToStartInput, returnToFromForm } from "@/lib/form-input";
import { createQueueFromEnv } from "@/lib/qstash-queue";
import { startAnalysis, type StartAnalysisErrorCode } from "@/lib/start-analysis";

export interface StartAnalysisFormState {
  error: string | null;
  /** Machine-readable reason, so the form can add a follow-up (e.g. pricing link). */
  code?: StartAnalysisErrorCode;
}

/**
 * Category-form action (`/categories/[slug]`). Dependencies are built per call (lazily), so `next build` needs
 * no env: QSTASH_TOKEN / WORKER_URL are only read when a job is actually enqueued.
 */
export async function startAnalysisAction(
  _prev: StartAnalysisFormState,
  formData: FormData,
): Promise<StartAnalysisFormState> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    redirect(`/signin?callbackUrl=${encodeURIComponent(returnToFromForm(formData))}`);
  }

  const result = await startAnalysis(
    { userId, input: formDataToStartInput(formData) },
    {
      db: prisma,
      queue: createQueueFromEnv(),
      getUser: (id) =>
        prisma.user.findUnique({
          where: { id },
          select: { credits: true, subscriptionStatus: true },
        }),
    },
  );

  if (!result.ok) return { error: result.error.message, code: result.error.code };
  // Outside any try/catch: `redirect` works by throwing.
  redirect(`/analyses/${result.analysisId}`);
}
