import { NextRequest, NextResponse } from "next/server";
import { unlink } from "fs/promises";
import path from "path";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { withAuth, jsonError, requireOrgAccess } from "@/lib/api";

/**
 * PATCH — edit an event/project entry (editor+).
 * DELETE — remove any library item; also deletes the uploaded file if present.
 */
const schema = z.object({
  title: z.string().trim().optional(),
  description: z.string().trim().optional(),
  eventDate: z.string().datetime().nullable().optional(),
});

export async function PATCH(req: NextRequest, { params }: { params: { orgId: string; id: string } }) {
  const raw = await req.json().catch(() => ({}));
  return withAuth(async (session) => {
    await requireOrgAccess(session.userId, params.orgId, "editor");
    const parsed = schema.safeParse(raw);
    if (!parsed.success) return jsonError(parsed.error.errors[0].message);
    const item = await prisma.mediaAsset.findFirst({ where: { id: params.id, organizationId: params.orgId } });
    if (!item) return jsonError("Item not found", 404);
    const d = parsed.data;
    await prisma.mediaAsset.update({
      where: { id: item.id },
      data: {
        ...(d.title !== undefined ? { title: d.title } : {}),
        ...(d.description !== undefined ? { description: d.description } : {}),
        ...(d.eventDate !== undefined ? { eventDate: d.eventDate ? new Date(d.eventDate) : null } : {}),
      },
    });
    return NextResponse.json({ ok: true });
  });
}

export async function DELETE(_req: NextRequest, { params }: { params: { orgId: string; id: string } }) {
  return withAuth(async (session) => {
    await requireOrgAccess(session.userId, params.orgId, "editor");
    const item = await prisma.mediaAsset.findFirst({ where: { id: params.id, organizationId: params.orgId } });
    if (!item) return jsonError("Item not found", 404);

    // Best-effort file cleanup for uploaded assets.
    if (item.url) {
      const base = item.url.split("/").pop();
      if (base && /^[a-zA-Z0-9_-]+\.[a-z0-9]+$/i.test(base)) {
        await unlink(path.join(process.cwd(), "public", "uploads", params.orgId, base)).catch(() => {});
      }
    }
    await prisma.mediaAsset.delete({ where: { id: item.id } });
    return NextResponse.json({ ok: true });
  });
}
