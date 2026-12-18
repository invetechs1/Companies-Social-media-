"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";

type SearchData = {
  totals: { clicks: number; impressions: number; ctr: number; position: number };
  topQueries: { query: string; clicks: number; impressions: number; position: number }[];
};
type Ga4Data = {
  users: number;
  sessions: number;
  pageViews: number;
  channels: { channel: string; users: number }[];
};
type Status = {
  configured: boolean;
  connected: boolean;
  canManage?: boolean;
  googleEmail?: string | null;
  searchConsoleSite?: string | null;
  ga4PropertyId?: string | null;
  sites?: string[];
  search?: SearchData | { error: string } | null;
  analytics?: Ga4Data | { error: string } | null;
  error?: string;
};

const nf = new Intl.NumberFormat("en-US");

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="card p-4">
      <div className="text-2xl font-bold">{value}</div>
      <div className="text-sm font-medium text-slate-600">{label}</div>
      {hint && <div className="text-xs text-slate-400 mt-0.5">{hint}</div>}
    </div>
  );
}

export default function WebPage() {
  const { orgId } = useParams<{ orgId: string }>();
  const qs = useSearchParams();
  const [data, setData] = useState<Status | null>(null);
  const [loading, setLoading] = useState(true);
  const [site, setSite] = useState("");
  const [ga4, setGa4] = useState("");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    const d: Status = await (await fetch(`/api/orgs/${orgId}/web`)).json();
    setData(d);
    setSite(d.searchConsoleSite || "");
    setGa4(d.ga4PropertyId || "");
    setLoading(false);
  }, [orgId]);

  useEffect(() => { load(); }, [load]);

  async function save() {
    setSaving(true);
    setMsg("");
    const res = await fetch(`/api/orgs/${orgId}/web`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ searchConsoleSite: site, ga4PropertyId: ga4 }),
    });
    const d = await res.json();
    setSaving(false);
    if (!res.ok) return setMsg(d.error || "Could not save");
    await load();
  }

  async function disconnect() {
    if (!confirm("Disconnect this Google account?")) return;
    await fetch(`/api/orgs/${orgId}/web`, { method: "DELETE" });
    await load();
  }

  const connectUrl = `/api/oauth/google-web/start?orgId=${encodeURIComponent(orgId)}`;

  return (
    <div className="max-w-4xl">
      <h1 className="text-2xl font-bold">Website &amp; Search</h1>
      <p className="text-slate-500 text-sm mt-1">
        Connect this company&apos;s Google account to see how many people searched for it (Google
        Search Console) and how many visited its website (Google Analytics).
      </p>

      {qs.get("connected") && (
        <div className="mt-4 rounded-lg bg-green-50 border border-green-200 text-green-800 text-sm p-3">
          Google connected ✓ — pick the site and property below if they aren&apos;t set.
        </div>
      )}
      {qs.get("error") && (
        <div className="mt-4 rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm p-3">
          {qs.get("error") === "google_not_configured"
            ? "Google OAuth isn't configured on the server (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET)."
            : qs.get("error") === "admin_required"
            ? "You need to be an admin of this workspace to connect Google."
            : `Connection error: ${qs.get("error")}`}
        </div>
      )}

      {loading && <p className="text-slate-400 text-sm mt-6">Loading…</p>}

      {!loading && data && !data.configured && (
        <div className="card p-6 mt-6">
          <h2 className="font-semibold">Google isn&apos;t configured yet</h2>
          <p className="text-sm text-slate-500 mt-1">
            Add <code className="bg-slate-100 px-1 rounded">GOOGLE_CLIENT_ID</code> and{" "}
            <code className="bg-slate-100 px-1 rounded">GOOGLE_CLIENT_SECRET</code> to the server
            environment, then come back to connect each company&apos;s account.
          </p>
        </div>
      )}

      {!loading && data?.configured && !data.connected && (
        <div className="card p-6 mt-6 text-center">
          <div className="text-4xl">🔎</div>
          <h2 className="font-semibold mt-2">Connect Google Search Console &amp; Analytics</h2>
          <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
            One secure sign-in gives this workspace read-only access to search impressions, clicks,
            top queries and website visitor numbers.
          </p>
          <a href={connectUrl} className="btn-primary inline-block mt-4">
            Connect Google
          </a>
        </div>
      )}

      {!loading && data?.connected && (
        <>
          <div className="mt-6 card p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm">
              <span className="text-slate-500">Connected account:</span>{" "}
              <span className="font-medium">{data.googleEmail || "Google account"}</span>
            </div>
            <div className={data.canManage ? "flex gap-2" : "hidden"}>
              <a href={connectUrl} className="btn-secondary !py-1 text-xs">Reconnect</a>
              <button onClick={disconnect} className="btn-secondary !py-1 text-xs text-red-600">
                Disconnect
              </button>
            </div>
          </div>

          {data.error && (
            <div className="mt-4 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-sm p-3">
              Google returned an error — try Reconnect. ({data.error})
            </div>
          )}

          {/* Site / property picker */}
          <div className={data.canManage ? "card p-5 mt-4" : "hidden"}>
            <h2 className="font-semibold text-sm">Which site &amp; property to report on</h2>
            <div className="grid sm:grid-cols-2 gap-4 mt-3">
              <div>
                <label className="text-xs font-medium text-slate-500">Search Console site</label>
                {data.sites && data.sites.length > 0 ? (
                  <select className="input mt-1" value={site} onChange={(e) => setSite(e.target.value)}>
                    <option value="">— none —</option>
                    {data.sites.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    className="input mt-1"
                    placeholder="https://example.com/"
                    value={site}
                    onChange={(e) => setSite(e.target.value)}
                  />
                )}
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500">GA4 property ID</label>
                <input
                  className="input mt-1"
                  placeholder="e.g. 123456789"
                  value={ga4}
                  onChange={(e) => setGa4(e.target.value)}
                />
                <p className="text-xs text-slate-400 mt-1">
                  Analytics → Admin → Property Settings → Property ID (numbers only).
                </p>
              </div>
            </div>
            <div className="mt-3 flex items-center gap-3">
              <button className="btn-primary !py-1.5 text-sm" onClick={save} disabled={saving}>
                {saving ? "Saving…" : "Save & refresh"}
              </button>
              {msg && <span className="text-sm text-red-600">{msg}</span>}
            </div>
          </div>

          {/* Search Console = "how many searched for the company" */}
          <h2 className="font-semibold mt-8 mb-2">How people found you on Google (last 28 days)</h2>
          {!data.searchConsoleSite ? (
            <p className="text-sm text-slate-400">Pick a Search Console site above to see this.</p>
          ) : data.search && "error" in data.search ? (
            <p className="text-sm text-amber-700">Couldn&apos;t load Search Console: {data.search.error}</p>
          ) : data.search ? (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <Stat label="Searches shown (impressions)" value={nf.format(data.search.totals.impressions)} hint="Times you appeared in search" />
                <Stat label="Clicks to your site" value={nf.format(data.search.totals.clicks)} />
                <Stat label="Click-through rate" value={`${(data.search.totals.ctr * 100).toFixed(1)}%`} />
                <Stat label="Avg. position" value={data.search.totals.position.toFixed(1)} hint="Lower is better" />
              </div>
              {data.search.topQueries.length > 0 && (
                <div className="card mt-4 overflow-hidden">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 text-slate-500 text-xs">
                      <tr>
                        <th className="text-left font-medium px-4 py-2">What they searched</th>
                        <th className="text-right font-medium px-4 py-2">Clicks</th>
                        <th className="text-right font-medium px-4 py-2">Impressions</th>
                        <th className="text-right font-medium px-4 py-2">Position</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.search.topQueries.map((q, i) => (
                        <tr key={i} className="border-t border-slate-100">
                          <td className="px-4 py-2">{q.query}</td>
                          <td className="px-4 py-2 text-right">{nf.format(q.clicks)}</td>
                          <td className="px-4 py-2 text-right">{nf.format(q.impressions)}</td>
                          <td className="px-4 py-2 text-right">{q.position.toFixed(1)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          ) : null}

          {/* GA4 = "how many visited the website" */}
          <h2 className="font-semibold mt-8 mb-2">Website visitors (last 28 days)</h2>
          {!data.ga4PropertyId ? (
            <p className="text-sm text-slate-400">Add your GA4 property ID above to see this.</p>
          ) : data.analytics && "error" in data.analytics ? (
            <p className="text-sm text-amber-700">Couldn&apos;t load Analytics: {data.analytics.error}</p>
          ) : data.analytics ? (
            <>
              <div className="grid grid-cols-3 gap-3">
                <Stat label="Visitors" value={nf.format(data.analytics.users)} />
                <Stat label="Sessions" value={nf.format(data.analytics.sessions)} />
                <Stat label="Page views" value={nf.format(data.analytics.pageViews)} />
              </div>
              {data.analytics.channels.length > 0 && (
                <div className="card p-5 mt-4">
                  <h3 className="text-sm font-semibold mb-3">Where visitors came from</h3>
                  <div className="space-y-2">
                    {data.analytics.channels.map((c, i) => {
                      const max = Math.max(...(data.analytics as Ga4Data).channels.map((x) => x.users), 1);
                      return (
                        <div key={i} className="flex items-center gap-3 text-sm">
                          <div className="w-32 shrink-0 text-slate-600">{c.channel}</div>
                          <div className="flex-1 bg-slate-100 rounded h-2">
                            <div className="bg-indigo-500 h-2 rounded" style={{ width: `${(c.users / max) * 100}%` }} />
                          </div>
                          <div className="w-16 text-right">{nf.format(c.users)}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          ) : null}
        </>
      )}
    </div>
  );
}
