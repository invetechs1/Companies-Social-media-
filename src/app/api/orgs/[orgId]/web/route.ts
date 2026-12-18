import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { withAuth, jsonError, requireOrgAccess } from "@/lib/api";
import {
  ensureGoogleToken,
  listSearchConsoleSites,
  fetchSearchConsole,
  fetchGa4,
} from "@/lib/webanalytics";

/**
 * GET /api/orgs/:orgId/web
 *
 * Returns the Google connection status and, when a site/property is chosen,
 * the live Search Console ("how many searched for the company") and GA4
 * ("how many visited the website") figures. Degrades gracefully: when Google
 * isn't connected it returns { connected: false } instead of erroring.
 */
export async function GET(_req: NextRequest, { params }: { params: { orgId: string } }) {
  return withAuth(async (session) => {
    const membership = await requireOrgAccess(session.userId, params.orgId);
    // The site list covers everything in the Google account (possibly other
    // clients' domains), so only those who can change the selection see it.
    const canManage = membership.role === "admin" || membership.role === "owner";

    const configured = !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
    const source = await prisma.webSource.findUnique({ where: { organizationId: params.orgId } });

    if (!source) {
      return NextResponse.json({ configured, connected: false });
    }

    const base = {
      configured,
      connected: true,
      canManage,
      googleEmail: source.googleEmail,
      searchConsoleSite: source.searchConsoleSite,
      ga4PropertyId: source.ga4PropertyId,
    };

    try {
      const accessToken = await ensureGoogleToken(source);

      // Available verified sites so the user can pick one.
      let sites: string[] = [];
      try {
        if (canManage) sites = await listSearchConsoleSites(accessToken);
      } catch {
        /* keep going — scope/permission may be limited */
      }

      const [search, analytics] = await Promise.all([
        source.searchConsoleSite
          ? fetchSearchConsole(accessToken, source.searchConsoleSite).catch((e) => ({
              error: String(e?.message || e),
            }))
          : Promise.resolve(null),
        source.ga4PropertyId
          ? fetchGa4(accessToken, source.ga4PropertyId).catch((e) => ({
              error: String(e?.message || e),
            }))
          : Promise.resolve(null),
      ]);

      return NextResponse.json({ ...base, sites, search, analytics });
    } catch (err: any) {
      // Token refresh failed etc. — still report connected so the UI can offer
      // a reconnect, but surface the error.
      return NextResponse.json({ ...base, error: String(err?.message || "google_error") });
    }
  });
}

const patchSchema = z.object({
  searchConsoleSite: z.string().trim().optional(),
  ga4PropertyId: z
    .string()
    .trim()
    .regex(/^\d*$/, "GA4 property ID is the numeric ID only, e.g. 123456789.")
    .optional(),
});

/** PATCH — choose which Search Console site + GA4 property to report on (admins+). */
export async function PATCH(req: NextRequest, { params }: { params: { orgId: string } }) {
  const raw = await req.json().catch(() => ({}));
  return withAuth(async (session) => {
    await requireOrgAccess(session.userId, params.orgId, "admin");
    const parsed = patchSchema.safeParse(raw);
    if (!parsed.success) return jsonError(parsed.error.errors[0].message);

    const source = await prisma.webSource.findUnique({ where: { organizationId: params.orgId } });
    if (!source) return jsonError("Google is not connected for this workspace.", 400);

    const data: Record<string, string | null> = {};
    if (parsed.data.searchConsoleSite !== undefined)
      data.searchConsoleSite = parsed.data.searchConsoleSite || null;
    if (parsed.data.ga4PropertyId !== undefined)
      data.ga4PropertyId = parsed.data.ga4PropertyId || null;

    await prisma.webSource.update({ where: { organizationId: params.orgId }, data });
    return NextResponse.json({ ok: true });
  });
}

/** DELETE — disconnect the Google account for this workspace (admins+). */
export async function DELETE(_req: NextRequest, { params }: { params: { orgId: string } }) {
  return withAuth(async (session) => {
    await requireOrgAccess(session.userId, params.orgId, "admin");
    await prisma.webSource
      .delete({ where: { organizationId: params.orgId } })
      .catch(() => null);
    return NextResponse.json({ ok: true });
  });
}
