import { prisma } from "./db";

/**
 * Google Search Console + Analytics (GA4) data access.
 *
 * Search Console answers "how many people searched for / found the company"
 * (impressions, clicks, queries, position). GA4 answers "how many visited the
 * website" (users, sessions, channels). Both use one Google OAuth token with
 * the webmasters.readonly + analytics.readonly scopes.
 */

const REFRESH_BUFFER_MS = 5 * 60 * 1000;

export const GOOGLE_WEB_SCOPES = [
  "https://www.googleapis.com/auth/webmasters.readonly",
  "https://www.googleapis.com/auth/analytics.readonly",
  "https://www.googleapis.com/auth/userinfo.email",
  "openid",
].join(" ");

type Source = {
  id: string;
  accessToken: string;
  refreshToken: string | null;
  tokenExpiresAt: Date | null;
};

/** Refresh the Google access token if it's expired (or about to be). */
export async function ensureGoogleToken(source: Source): Promise<string> {
  const needsRefresh =
    !source.tokenExpiresAt || source.tokenExpiresAt.getTime() - Date.now() < REFRESH_BUFFER_MS;
  if (!needsRefresh || !source.refreshToken) return source.accessToken;

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      refresh_token: source.refreshToken,
      client_id: process.env.GOOGLE_CLIENT_ID || "",
      client_secret: process.env.GOOGLE_CLIENT_SECRET || "",
      grant_type: "refresh_token",
    }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`Google token refresh failed: ${JSON.stringify(json)}`);
  const accessToken = json.access_token as string;
  await prisma.webSource.update({
    where: { id: source.id },
    data: {
      accessToken,
      tokenExpiresAt: json.expires_in ? new Date(Date.now() + json.expires_in * 1000) : null,
    },
  });
  return accessToken;
}

function dateRange(days: number) {
  const to = new Date();
  const from = new Date(to.getTime() - days * 86400e3);
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  return { startDate: fmt(from), endDate: fmt(to) };
}

/** Verified Search Console sites available to the connected Google account. */
export async function listSearchConsoleSites(accessToken: string): Promise<string[]> {
  const res = await fetch("https://www.googleapis.com/webmasters/v3/sites", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`Search Console sites failed: ${JSON.stringify(json)}`);
  return (json.siteEntry || [])
    .filter((s: any) => s.permissionLevel && s.permissionLevel !== "siteUnverifiedUser")
    .map((s: any) => s.siteUrl);
}

export interface SearchConsoleData {
  totals: { clicks: number; impressions: number; ctr: number; position: number };
  topQueries: { query: string; clicks: number; impressions: number; position: number }[];
}

export async function fetchSearchConsole(
  accessToken: string,
  siteUrl: string,
  days = 28
): Promise<SearchConsoleData> {
  const { startDate, endDate } = dateRange(days);
  const base = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`;
  const headers = { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" };

  const [totalsRes, queriesRes] = await Promise.all([
    fetch(base, { method: "POST", headers, body: JSON.stringify({ startDate, endDate }) }),
    fetch(base, {
      method: "POST",
      headers,
      body: JSON.stringify({ startDate, endDate, dimensions: ["query"], rowLimit: 15 }),
    }),
  ]);
  const totalsJson = await totalsRes.json();
  if (!totalsRes.ok) throw new Error(`Search Console query failed: ${JSON.stringify(totalsJson)}`);
  const queriesJson = await queriesRes.json();

  const t = totalsJson.rows?.[0] || {};
  return {
    totals: {
      clicks: Math.round(t.clicks || 0),
      impressions: Math.round(t.impressions || 0),
      ctr: t.ctr || 0,
      position: t.position || 0,
    },
    topQueries: (queriesJson.rows || []).map((r: any) => ({
      query: r.keys?.[0] || "",
      clicks: Math.round(r.clicks || 0),
      impressions: Math.round(r.impressions || 0),
      position: r.position || 0,
    })),
  };
}

export interface Ga4Data {
  users: number;
  sessions: number;
  pageViews: number;
  channels: { channel: string; users: number }[];
}

export async function fetchGa4(accessToken: string, propertyId: string, days = 28): Promise<Ga4Data> {
  const { startDate, endDate } = dateRange(days);
  const url = `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`;
  const headers = { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" };

  const [totalsRes, channelRes] = await Promise.all([
    fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        dateRanges: [{ startDate, endDate }],
        metrics: [{ name: "activeUsers" }, { name: "sessions" }, { name: "screenPageViews" }],
      }),
    }),
    fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        dateRanges: [{ startDate, endDate }],
        dimensions: [{ name: "sessionDefaultChannelGroup" }],
        metrics: [{ name: "activeUsers" }],
        limit: 8,
      }),
    }),
  ]);
  const totalsJson = await totalsRes.json();
  if (!totalsRes.ok) throw new Error(`GA4 report failed: ${JSON.stringify(totalsJson)}`);
  const channelJson = await channelRes.json();

  const row = totalsJson.rows?.[0]?.metricValues || [];
  return {
    users: Math.round(Number(row[0]?.value || 0)),
    sessions: Math.round(Number(row[1]?.value || 0)),
    pageViews: Math.round(Number(row[2]?.value || 0)),
    channels: (channelJson.rows || []).map((r: any) => ({
      channel: r.dimensionValues?.[0]?.value || "Other",
      users: Math.round(Number(r.metricValues?.[0]?.value || 0)),
    })),
  };
}
