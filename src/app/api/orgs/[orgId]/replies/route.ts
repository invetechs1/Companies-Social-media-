import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { withAuth, jsonError, requireOrgAccess } from "@/lib/api";
import { isAiConfigured } from "@/lib/ai";
import { generateReplyDrafts } from "@/lib/agent";

/**
 * GET  — list reply drafts for this workspace (optionally ?status=pending).
 * POST — scan recent comments and draft replies (admin+).
 */
export async function GET(req: NextRequest, { params }: { params: { orgId: string } }) {
  return withAuth(async (session) => {
    await requireOrgAccess(session.userId, params.orgId);
    const status = req.nextUrl.searchParams.get("status") || undefined;
    const drafts = await prisma.replyDraft.findMany({
      where: { organizationId: params.orgId, ...(status ? { status } : {}) },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    return NextResponse.json({ drafts });
  });
}

export async function POST(_req: NextRequest, { params }: { params: { orgId: string } }) {
  return withAuth(async (session) => {
    await requireOrgAccess(session.userId, params.orgId, "admin");
    if (!isAiConfigured())
      return jsonError("AI is not configured. Set ANTHROPIC_API_KEY in .env.", 501);
    try {
      const result = await generateReplyDrafts(params.orgId);
      return NextResponse.json({ ok: true, result });
    } catch (err: any) {
      return jsonError(String(err?.message || "Could not draft replies"), 500);
    }
  });
}
