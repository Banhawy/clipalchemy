import { notFound, redirect } from "next/navigation";
import { getAnalysisForUser, prisma } from "@clipalchemy/db";
import { auth } from "@/auth";
import { SiteHeader } from "@/components/SiteHeader";
import { requireUserId } from "@/lib/guards";
import { AnalysisResult } from "./AnalysisResult";

export const metadata = { title: "Analysis · ClipAlchemy" };
export const dynamic = "force-dynamic";

export default async function AnalysisPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const userId = requireUserId(await auth(), redirect);
  const analysis = await getAnalysisForUser(prisma, id, userId);
  if (!analysis) notFound();

  return (
    <>
      <SiteHeader />
      <main className="content-page">
        <AnalysisResult initial={analysis} />
      </main>
    </>
  );
}
