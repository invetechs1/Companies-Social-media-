/**
 * Exchanges Meta's user token for a long-lived one. Page tokens read with a
 * long-lived user token don't expire on a timer, so Facebook/Instagram stay
 * connected. Falls back to the original token if the exchange is refused.
 */
export async function longLivedUserToken(graph: string, token: string): Promise<string> {
  try {
    const res = await fetch(
      `${graph}/oauth/access_token?` +
        new URLSearchParams({
          grant_type: "fb_exchange_token",
          client_id: process.env.META_APP_ID || "",
          client_secret: process.env.META_APP_SECRET || "",
          fb_exchange_token: token,
        })
    );
    const json = await res.json();
    if (res.ok && json.access_token) return json.access_token;
    console.error("[meta] long-lived token exchange refused:", json?.error?.message || res.status);
  } catch (err: any) {
    console.error("[meta] long-lived token exchange failed:", err?.message || err);
  }
  return token;
}
