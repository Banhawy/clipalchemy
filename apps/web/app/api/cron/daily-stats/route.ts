import { NextResponse } from "next/server";
import { computeDailyStats, prisma } from "@clipalchemy/db";
import { buildProvidersFromEnv } from "@/lib/analytics";
import { checkCronAuth, resolveCronDate } from "@/lib/analytics/cron";

// Never prerender/cache: this is a side-effecting job triggered by Vercel Cron.
export const dynamic = "force-dynamic";

/**
 * Recomputes one day of stats (yesterday UTC by default; `?date=YYYY-MM-DD` to backfill).
 * Vercel Cron sends `Authorization: Bearer ${CRON_SECRET}` automatically when the
 * `CRON_SECRET` env var is set on the project.
 */
export async function GET(request: Request) {
  const auth = checkCronAuth(process.env.CRON_SECRET, request.headers.get("authorization"));
  if (auth === "misconfigured") {
    return NextResponse.json(
      { ok: false, error: "CRON_SECRET is not configured; refusing to run the daily-stats job." },
      { status: 500 },
    );
  }
  if (auth === "unauthorized") {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const target = resolveCronDate(new URL(request.url).searchParams.get("date"));
  if (!target.ok) {
    return NextResponse.json({ ok: false, error: target.error }, { status: 400 });
  }

  try {
    const summary = await computeDailyStats({
      db: prisma,
      date: target.date,
      providers: buildProvidersFromEnv(),
    });
    return NextResponse.json({ ok: true, ...summary });
  } catch (error) {
    // DB failure: the only thing that can fail the job. Log the message, return a generic body.
    console.error("daily-stats job failed:", error instanceof Error ? error.message : error);
    return NextResponse.json({ ok: false, error: "Failed to compute daily stats." }, { status: 500 });
  }
}
