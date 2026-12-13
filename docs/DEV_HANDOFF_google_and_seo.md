# Developer Handoff — Google Integration & Smart SEO

**Project:** Bassir Social Pro
**Date:** 2026-12-13
**Scope:** Two new features, both merged to `main`.

- **PR #19** — Per-company Google Search Console + Analytics ("Website & Search")
- **PR #18** — Smart SEO keyword builder (per company, by activity)

Both features **degrade gracefully**: with no credentials/connection they show a
clear "not configured / not connected" state and never crash the app.

---

## Feature 1 — Website & Search (Google Search Console + Analytics GA4)

### What it does
Each workspace (company) can connect its own Google account and see, on one page:

- **How many people searched for the company** — from **Google Search Console**:
  impressions, clicks, CTR, average position, and the top search queries.
- **How many visited the website** — from **Google Analytics (GA4)**:
  users (visitors), sessions, page views, and traffic by channel.

Date window is the **last 28 days**.

### Data model (`prisma/schema.prisma`)
Added to `Organization`:
```prisma
industry    String?   // free-text business activity (also used by SEO)
seoKeywords String?   // JSON of last generated keyword clusters (SEO feature)
webSource   WebSource?
```
New model — **one Google connection per organization**:
```prisma
model WebSource {
  id                String    @id @default(cuid())
  organization      Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  organizationId    String    @unique
  accessToken       String
  refreshToken      String?
  tokenExpiresAt    DateTime?
  googleEmail       String?
  searchConsoleSite String?   // chosen verified site, e.g. "https://example.com/"
  ga4PropertyId     String?   // numeric GA4 property id, e.g. "123456789"
  status            String    @default("connected")
  createdAt         DateTime  @default(now())
}
```
Schema is applied automatically on deploy (`docker/entrypoint.sh` runs
`prisma db push` on every start).

### Files
| File | Purpose |
|------|---------|
| `src/lib/webanalytics.ts` | Google REST client: token refresh, list verified sites, `fetchSearchConsole()`, `fetchGa4()`. Exports `GOOGLE_WEB_SCOPES`. |
| `src/app/api/oauth/google-web/start/route.ts` | Begins OAuth (admin-only). Reuses `GOOGLE_CLIENT_ID/SECRET`, requests `webmasters.readonly` + `analytics.readonly` + `userinfo.email`. |
| `src/app/api/oauth/google-web/callback/route.ts` | Exchanges code → tokens, stores `WebSource`, grabs account email, auto-selects a lone verified site. |
| `src/app/api/orgs/[orgId]/web/route.ts` | `GET` status + live data; `PATCH` set site/property (admin); `DELETE` disconnect (admin). |
| `src/app/dashboard/[orgId]/web/page.tsx` | "Website & Search" UI: connect button, site/property picker, stat tiles, top-queries table, channels bar chart. |
| `src/app/dashboard/[orgId]/sidebar.tsx` | Nav item `🌐 Website & Search`. |
| `src/lib/i18n.ts` | `nav.web` label (EN: "Website & Search", AR: "الموقع والبحث"). |

### OAuth flow
It is **not** a social provider, so it uses its own routes (provider key
`"google-web"` in the existing `OAuthState` table) rather than the generic
`/api/oauth/[provider]` adapter.

```
User clicks "Connect Google"
  → GET /api/oauth/google-web/start?orgId=...   (admin check, creates OAuthState)
  → Google consent (offline access, prompt=consent for a refresh token)
  → GET /api/oauth/google-web/callback?code=&state=
       exchange code → access+refresh tokens
       fetch account email (best-effort)
       auto-select site if exactly one verified site
       upsert WebSource
  → redirect /dashboard/{orgId}/web?connected=1
```
`ensureGoogleToken()` refreshes the access token (5-min buffer) and writes the
new token back to `WebSource` before each data fetch.

### API — `/api/orgs/:orgId/web`
- **GET** (any member): returns
  ```jsonc
  // not connected:
  { "configured": true, "connected": false }
  // connected:
  {
    "configured": true, "connected": true,
    "googleEmail": "...", "searchConsoleSite": "...", "ga4PropertyId": "...",
    "sites": ["https://example.com/", ...],           // verified sites to pick from
    "search": { "totals": {clicks,impressions,ctr,position}, "topQueries": [...] },
    "analytics": { "users", "sessions", "pageViews", "channels": [...] }
  }
  ```
  `search`/`analytics` are `null` until a site/property is chosen, and become
  `{ "error": "..." }` if that individual Google call fails (the page still renders).
- **PATCH** (admin): `{ searchConsoleSite?, ga4PropertyId? }` — GA4 id must be numeric.
- **DELETE** (admin): removes the `WebSource` (disconnect).

### Server setup required
One Google Cloud OAuth client powers **both** YouTube publishing and this feature.
In Google Cloud Console:
1. Enable **Search Console API** and **Google Analytics Data API**.
2. Add the redirect URI: `{APP_URL}/api/oauth/google-web/callback`
   (alongside the existing YouTube `.../api/oauth/youtube/callback`).
3. Env (already in `.env.example`):
   ```
   GOOGLE_CLIENT_ID=""
   GOOGLE_CLIENT_SECRET=""
   APP_URL="https://your-domain"
   ```
The GA4 property id is the numeric id from Analytics → Admin → Property Settings.
The Google account must have access to the Search Console site and GA4 property.

---

## Feature 2 — Smart SEO keyword builder

### What it does
Generates **supporting SEO keywords for each company based on its activity**,
using AI. Output is clustered and bilingual (Arabic + English):
`primary`, `longTail`, `local`, `hashtags`, `contentIdeas`. Results are stored
on the organization and shown with copy-to-clipboard.

### Files
| File | Purpose |
|------|---------|
| `src/lib/ai.ts` → `generateSeoKeywords(companyName, industry)` | Calls Anthropic, returns `SeoKeywords`. Robust JSON extraction (handles fenced/prose-wrapped output, filters non-strings). Gated by `isAiConfigured()`. |
| `src/app/api/orgs/[orgId]/seo/keywords/route.ts` | `POST` (admin) generate + store; `GET` returns stored `{industry, keywords}`. |
| `src/app/dashboard/[orgId]/seo/page.tsx` | UI: activity textarea, Generate, 5 clustered sections with copy buttons. |
| `src/app/dashboard/[orgId]/sidebar.tsx` / `src/lib/i18n.ts` | Nav `🔍 SEO keywords` (`nav.seo`). |

### API — `/api/orgs/:orgId/seo/keywords`
- **POST** (admin): `{ industry: string }` → `{ keywords: SeoKeywords }`.
  Stores `Organization.industry` + `Organization.seoKeywords` (JSON).
  Returns **501** with a clear message if `ANTHROPIC_API_KEY` is missing.
- **GET** (any member): `{ industry, keywords | null }`.

### Server setup required
```
ANTHROPIC_API_KEY=""
AI_MODEL="claude-opus-5-5"   # optional override; this is the default
```

---

## Testing performed
- `npm run build` — passes for both features.
- Auth gating: unauthenticated `GET` → 401; OAuth start without a session → `/login`.
- Graceful degradation: authed `GET /web` with no Google env → `{configured:false,connected:false}`;
  OAuth start with no Google env → redirect `?error=google_not_configured`;
  SEO `POST` with no `ANTHROPIC_API_KEY` → 501 with a readable message.
- Validation: `PATCH /web` when not connected → 400; non-numeric GA4 id → validation error.
- Pages render for an authenticated admin.

> Note: live Google and live AI calls cannot be exercised in the build sandbox
> (no verified property / no real API key), so those paths were built and
> reviewed for graceful degradation rather than executed end-to-end. Verify
> against a real Google account + API key in staging.

## Where to look first
Start at the two dashboard pages (`web/page.tsx`, `seo/page.tsx`), then their
API routes, then `src/lib/webanalytics.ts` and `src/lib/ai.ts`.
