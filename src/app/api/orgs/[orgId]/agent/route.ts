import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { withAuth, jsonError, requireOrgAccess } from "@/lib/api";
import { isAiConfigured } from "@/lib/ai";
import { generateDailyPosts, generateReplyDrafts } from "@/lib/agent";

/**
 * GET  — agent settings + a status snapshot (configured, last run, how many
 *        agent items are waiting for approval).
 * PATCH — update the agent settings (admin+).
 * POST  — run the agent now: { task: "posts" | "replies" | "both" } (admin+).
 */
export async function GET(_req: NextRequest, { params }: { params: { orgId: string } }) {
  return withAuth(async (session) => {
    await requireOrgAccess(session.userId, params.orgId);
    const org = await prisma.organization.findUnique({ where: { id: params.orgId } });
    if (!org) return jsonError("Workspace not found", 404);

    const [pendingPosts, pendingReplies, flaggedReplies] = await Promise.all([
      prisma.post.count({ where: { organizationId: params.orgId, source: "agent", status: "pending_approval" } }),
      prisma.replyDraft.count({ where: { organizationId: params.orgId, status: "pending" } }),
      prisma.replyDraft.count({ where: { organizationId: params.orgId, status: "skipped" } }),
    ]);

    return NextResponse.json({
      configured: isAiConfigured(),
      settings: {
        agentEnabled: org.agentEnabled,
        agentPostsPerDay: org.agentPostsPerDay,
        agentTone: org.agentTone || "",
        agentDialect: org.agentDialect,
      },
      status: {
        lastRunAt: org.agentLastRunAt,
        pendingPosts,
        pendingReplies,
        flaggedReplies,
      },
    });
  });
}

const patchSchema = z.object({
  agentEnabled: z.boolean().optional(),
  agentPostsPerDay: z.number().int().min(1).max(6).optional(),
  agentTone: z.string().max(500).optional(),
  agentDialect: z.enum(["saudi", "gulf", "msa"]).optional(),
});

export async function PATCH(req: NextRequest, { params }: { params: { orgId: string } }) {
  const raw = await req.json().catch(() => ({}));
  return withAuth(async (session) => {
    await requireOrgAccess(session.userId, params.orgId, "admin");
    const parsed = patchSchema.safeParse(raw);
    if (!parsed.success) return jsonError(parsed.error.errors[0].message);
    const d = parsed.data;
    await prisma.organization.update({
      where: { id: params.orgId },
      data: {
        ...(d.agentEnabled !== undefined ? { agentEnabled: d.agentEnabled } : {}),
        ...(d.agentPostsPerDay !== undefined ? { agentPostsPerDay: d.agentPostsPerDay } : {}),
        ...(d.agentTone !== undefined ? { agentTone: d.agentTone || null } : {}),
        ...(d.agentDialect !== undefined ? { agentDialect: d.agentDialect } : {}),
      },
    });
    return NextResponse.json({ ok: true });
  });
}

const runSchema = z.object({
  task: z.enum(["posts", "replies", "both"]).default("both"),
  count: z.number().int().min(1).max(6).optional(),
});

export async function POST(req: NextRequest, { params }: { params: { orgId: string } }) {
  const raw = await req.json().catch(() => ({}));
  return withAuth(async (session) => {
    await requireOrgAccess(session.userId, params.orgId, "admin");
    if (!isAiConfigured())
      return jsonError("AI is not configured. Set ANTHROPIC_API_KEY in .env.", 501);
    const parsed = runSchema.safeParse(raw);
    if (!parsed.success) return jsonError(parsed.error.errors[0].message);
    const { task, count } = parsed.data;

    const out: { posts?: unknown; replies?: unknown } = {};
    try {
      if (task === "posts" || task === "both") {
        out.posts = await generateDailyPosts(params.orgId, { count });
      }
      if (task === "replies" || task === "both") {
        out.replies = await generateReplyDrafts(params.orgId);
      }
    } catch (err: any) {
      return jsonError(String(err?.message || "Agent run failed"), 500);
    }
    return NextResponse.json({ ok: true, ...out });
  });
}
