import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { withAuth, jsonError, requireOrgAccess } from "@/lib/api";
import { generateSeoKeywords, isAiConfigured } from "@/lib/ai";

const schema = z.object({ industry: z.string().min(2, "Describe the company's activity.").max(2000, "Keep the description under 2000 characters.") });

/**
 * POST /api/orgs/:orgId/seo/keywords
 * Generates supporting SEO keyword clusters from the company's activity and
 * stores them on the workspace (admins+). Gated by ANTHROPIC_API_KEY.
 */
export async function POST(req: NextRequest, { params }: { params: { orgId: string } }) {
  const raw = await req.json().catch(() => ({}));
  return withAuth(async (session) => {
    await requireOrgAccess(session.userId, params.orgId, "admin");
    if (!isAiConfigured())
      return jsonError("AI is not configured. Set ANTHROPIC_API_KEY in .env.", 501);
    const parsed = schema.safeParse(raw);
    if (!parsed.success) return jsonError(parsed.error.errors[0].message);

    const org = await prisma.organization.findUnique({ where: { id: params.orgId } });
    if (!org) return jsonError("Workspace not found", 404);

    try {
      const keywords = await generateSeoKeywords(org.name, parsed.data.industry);
      await prisma.organization.update({
        where: { id: params.orgId },
        data: { industry: parsed.data.industry, seoKeywords: JSON.stringify(keywords) },
      });
      return NextResponse.json({ keywords });
    } catch (err: any) {
      return jsonError(String(err?.message || "Keyword generation failed"), 500);
    }
  });
}

/** GET — returns the stored keywords + industry for this workspace. */
export async function GET(_req: NextRequest, { params }: { params: { orgId: string } }) {
  return withAuth(async (session) => {
    await requireOrgAccess(session.userId, params.orgId);
    const org = await prisma.organization.findUnique({ where: { id: params.orgId } });
    if (!org) return jsonError("Workspace not found", 404);
    return NextResponse.json({
      industry: org.industry || "",
      keywords: org.seoKeywords ? JSON.parse(org.seoKeywords) : null,
    });
  });
}
