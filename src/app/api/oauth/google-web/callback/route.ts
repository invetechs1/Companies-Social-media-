import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { APP_URL } from "@/lib/providers/types";
import { consumeOAuthState } from "@/lib/oauthState";
import { listSearchConsoleSites } from "@/lib/webanalytics";

/**
 * GET /api/oauth/google-web/callback?code=...&state=...
 *
 * Exchanges the code for Google tokens and stores a WebSource for the org.
 * If the account already has verified Search Console sites and only one of
 * them, we pre-select it so the dashboard shows data immediately; otherwise
 * the user picks the site/property on the Website & Search page.
 */
export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  if (!code || !state) {
    return NextResponse.redirect(new URL("/dashboard?error=oauth_denied", APP_URL));
  }

  const result = await consumeOAuthState(state, "google-web");
  if (!result.saved) {
    return NextResponse.redirect(new URL(`/dashboard?error=${result.error}`, APP_URL));
  }
  const orgId = result.saved.organizationId;

  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID || "",
        client_secret: process.env.GOOGLE_CLIENT_SECRET || "",
        redirect_uri: `${APP_URL}/api/oauth/google-web/callback`,
        grant_type: "authorization_code",
      }),
    });
    const token = await tokenRes.json();
    if (!tokenRes.ok) throw new Error(`token exchange failed: ${JSON.stringify(token)}`);

    const accessToken = token.access_token as string;
    const refreshToken = (token.refresh_token as string) || null;
    const tokenExpiresAt = token.expires_in ? new Date(Date.now() + token.expires_in * 1000) : null;

    // Best-effort: fetch the account email and auto-select a lone verified site.
    let googleEmail: string | null = null;
    try {
      const me = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (me.ok) googleEmail = (await me.json()).email || null;
    } catch {
      /* ignore */
    }

    let searchConsoleSite: string | null = null;
    try {
      const sites = await listSearchConsoleSites(accessToken);
      if (sites.length === 1) searchConsoleSite = sites[0];
    } catch {
      /* ignore — user can pick later */
    }

    // A different Google account must not inherit the previous one's site/property.
    const existing = await prisma.webSource.findUnique({ where: { organizationId: orgId } });
    const sameAccount = !!existing?.googleEmail && existing.googleEmail === googleEmail;
    const update = {
      accessToken,
      // Google may omit the refresh token on re-consent; keep ours for the same account.
      refreshToken: refreshToken ?? (sameAccount ? existing!.refreshToken : null),
      tokenExpiresAt,
      googleEmail,
      status: "connected",
      ...(sameAccount ? {} : { searchConsoleSite, ga4PropertyId: null }),
    };
    await prisma.webSource.upsert({
      where: { organizationId: orgId },
      update,
      create: {
        organizationId: orgId,
        accessToken,
        refreshToken,
        tokenExpiresAt,
        googleEmail,
        searchConsoleSite,
        status: "connected",
      },
    });

    return NextResponse.redirect(new URL(`/dashboard/${orgId}/web?connected=1`, APP_URL));
  } catch (err: any) {
    console.error("google-web callback error:", err);
    return NextResponse.redirect(
      new URL(
        `/dashboard/${orgId}/web?error=${encodeURIComponent(String(err?.message || "oauth_failed").slice(0, 200))}`,
        APP_URL
      )
    );
  }
}
