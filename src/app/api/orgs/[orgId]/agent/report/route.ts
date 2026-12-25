import { NextRequest, NextResponse } from "next/server";
import { withAuth, jsonError, requireOrgAccess } from "@/lib/api";
import { buildAgentWeekly, renderAgentWeeklyHtml } from "@/lib/agentReport";

/**
 * GET /api/orgs/:orgId/agent/report
 * Renders the agent's weekly report (performance + agent activity + AI
 * analysis) as a standalone HTML page the owner can read or Save-as-PDF.
 */
export async function GET(_req: NextRequest, { params }: { params: { orgId: string } }) {
  return withAuth(async (session) => {
    await requireOrgAccess(session.userId, params.orgId);
    const weekly = await buildAgentWeekly(params.orgId);
    if (!weekly) return jsonError("Workspace not found", 404);
    return new NextResponse(renderAgentWeeklyHtml(weekly), {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  });
}
