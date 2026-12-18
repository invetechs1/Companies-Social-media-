import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { prisma } from "@/lib/db";
import { getSession, requireOrgAccess } from "@/lib/auth";
import { APP_URL } from "@/lib/providers/types";
import { GOOGLE_WEB_SCOPES } from "@/lib/webanalytics";

/**
 * GET /api/oauth/google-web/start?orgId=...
 *
 * Connects a company's Google account for Search Console + Analytics (GA4).
 * Reuses the GOOGLE_CLIENT_ID/SECRET already used for YouTube, but asks for the
 * webmasters.readonly + analytics.readonly scopes instead of social scopes.
 * This is NOT a social provider, so it has its own route rather than the
 * generic [provider] adapter.
 */
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.redirect(new URL("/login", APP_URL));

  const orgId = req.nextUrl.searchParams.get("orgId");
  if (!orgId) return NextResponse.json({ error: "orgId is required" }, { status: 400 });

  try {
    await requireOrgAccess(session.userId, orgId, "admin");
  } catch (err: any) {
    if (err?.message === "FORBIDDEN") {
      return NextResponse.redirect(
        new URL(`/dashboard/${encodeURIComponent(orgId)}/web?error=admin_required`, APP_URL)
      );
    }
    throw err;
  }

  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId || !process.env.GOOGLE_CLIENT_SECRET) {
    return NextResponse.redirect(
      new URL(`/dashboard/${orgId}/web?error=google_not_configured`, APP_URL)
    );
  }

  const state = crypto.randomBytes(24).toString("hex");
  await prisma.oAuthState.create({
    data: { state, provider: "google-web", organizationId: orgId, userId: session.userId },
  });

  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", `${APP_URL}/api/oauth/google-web/callback`);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GOOGLE_WEB_SCOPES);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", state);

  return NextResponse.redirect(url.toString());
}
