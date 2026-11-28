import { NextResponse } from "next/server";
import { prisma } from "@clipalchemy/db";
import { auth } from "@/auth";
import { getAnalysisResponse } from "@/lib/analysis-api";

// Per-user, per-request data: never cache (the client polls this).
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const [{ id }, session] = await Promise.all([params, auth()]);
  const result = await getAnalysisResponse({ userId: session?.user?.id, id }, { db: prisma });
  return NextResponse.json(result.body, {
    status: result.status,
    headers: { "Cache-Control": "no-store" },
  });
}
