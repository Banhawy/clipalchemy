/**
 * Logic for `GET /api/analyses/[id]` as a pure function, so the status/ownership matrix is
 * testable without Next or a DB. The route handler is a thin wrapper around this.
 */
import { getAnalysisForUser, type AnalysisQueryDb, type AnalysisView } from "@clipalchemy/db";

export type GetAnalysisResponse =
  | { status: 200; body: AnalysisView }
  | { status: 401; body: { error: "unauthorized" } }
  | { status: 404; body: { error: "not_found" } };

export async function getAnalysisResponse(
  args: { userId: string | null | undefined; id: string },
  deps: { db: AnalysisQueryDb },
): Promise<GetAnalysisResponse> {
  if (!args.userId) return { status: 401, body: { error: "unauthorized" } };
  const analysis = await getAnalysisForUser(deps.db, args.id, args.userId);
  // Not found and not-yours are deliberately identical (no id enumeration).
  if (!analysis) return { status: 404, body: { error: "not_found" } };
  return { status: 200, body: analysis };
}
