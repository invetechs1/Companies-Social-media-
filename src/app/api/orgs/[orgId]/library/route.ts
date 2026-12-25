import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { withAuth, jsonError, requireOrgAccess } from "@/lib/api";

/**
 * Text-based library entries: company "events" and "projects" the agent draws
 * on to write posts. (Image/video uploads keep going through /media.)
 *
 * GET  — list all library items (images, videos, events, projects).
 * POST — add an event or project entry (editor+).
 */
export async function GET(_req: NextRequest, { params }: { params: { orgId: string } }) {
  return withAuth(async (session) => {
    await requireOrgAccess(session.userId, params.orgId);
    const items = await prisma.mediaAsset.findMany({
      where: { organizationId: params.orgId },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json({ items });
  });
}

const schema = z.object({
  kind: z.enum(["event", "project"]),
  title: z.string().trim().min(2, "Add a title."),
  description: z.string().trim().min(2, "Describe it so the agent has something to work with."),
  eventDate: z.string().datetime().nullable().optional(),
});

export async function POST(req: NextRequest, { params }: { params: { orgId: string } }) {
  const raw = await req.json().catch(() => ({}));
  return withAuth(async (session) => {
    await requireOrgAccess(session.userId, params.orgId, "editor");
    const parsed = schema.safeParse(raw);
    if (!parsed.success) return jsonError(parsed.error.errors[0].message);
    const { kind, title, description, eventDate } = parsed.data;
    const item = await prisma.mediaAsset.create({
      data: {
        kind,
        title,
        description,
        eventDate: eventDate ? new Date(eventDate) : null,
        organizationId: params.orgId,
      },
    });
    return NextResponse.json({ item });
  });
}
