import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { withAuth, jsonError, requireOrgAccess } from "@/lib/api";
import { replyInInbox } from "@/lib/inbox";

/**
 * PATCH — act on a reply draft (admin+):
 *   { action: "approve", text? }  → post the (optionally edited) reply, mark posted
 *   { action: "save", text }      → save an edited draft without posting
 *   { action: "reject" }          → discard the draft
 * DELETE — remove the draft.
 */
const schema = z.object({
  action: z.enum(["approve", "save", "reject"]),
  text: z.string().trim().optional(),
});

export async function PATCH(req: NextRequest, { params }: { params: { orgId: string; id: string } }) {
  const raw = await req.json().catch(() => ({}));
  return withAuth(async (session) => {
    await requireOrgAccess(session.userId, params.orgId, "admin");
    const parsed = schema.safeParse(raw);
    if (!parsed.success) return jsonError(parsed.error.errors[0].message);

    const draft = await prisma.replyDraft.findFirst({
      where: { id: params.id, organizationId: params.orgId },
    });
    if (!draft) return jsonError("Reply not found", 404);

    if (parsed.data.action === "reject") {
      await prisma.replyDraft.update({ where: { id: draft.id }, data: { status: "rejected" } });
      return NextResponse.json({ ok: true });
    }

    const text = (parsed.data.text ?? draft.suggestedReply).trim();
    if (!text) return jsonError("Reply text is empty.");

    if (parsed.data.action === "save") {
      await prisma.replyDraft.update({ where: { id: draft.id }, data: { suggestedReply: text } });
      return NextResponse.json({ ok: true });
    }

    // approve → post it to the platform, then mark posted.
    try {
      await replyInInbox(draft.socialAccountId, draft.externalCommentId, text);
    } catch (err: any) {
      await prisma.replyDraft.update({
        where: { id: draft.id },
        data: { status: "failed", errorMessage: String(err?.message || "post failed").slice(0, 300), suggestedReply: text },
      });
      return jsonError(String(err?.message || "Could not post the reply"), 500);
    }
    await prisma.replyDraft.update({
      where: { id: draft.id },
      data: { status: "posted", suggestedReply: text, errorMessage: null },
    });
    return NextResponse.json({ ok: true });
  });
}

export async function DELETE(_req: NextRequest, { params }: { params: { orgId: string; id: string } }) {
  return withAuth(async (session) => {
    await requireOrgAccess(session.userId, params.orgId, "admin");
    await prisma.replyDraft.deleteMany({ where: { id: params.id, organizationId: params.orgId } });
    return NextResponse.json({ ok: true });
  });
}
