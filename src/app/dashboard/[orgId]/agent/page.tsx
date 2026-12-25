"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";

type Settings = { agentEnabled: boolean; agentPostsPerDay: number; agentTone: string; agentDialect: string };
type Status = { lastRunAt: string | null; pendingPosts: number; pendingReplies: number; flaggedReplies: number };
type Data = { configured: boolean; settings: Settings; status: Status };

export default function AgentPage() {
  const { orgId } = useParams<{ orgId: string }>();
  const [data, setData] = useState<Data | null>(null);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [result, setResult] = useState<string>("");

  const load = useCallback(async () => {
    const d = await (await fetch(`/api/orgs/${orgId}/agent`)).json();
    setData(d);
  }, [orgId]);

  useEffect(() => { load(); }, [load]);

  async function saveSettings(patch: Partial<Settings>) {
    if (!data) return;
    setData({ ...data, settings: { ...data.settings, ...patch } });
    await fetch(`/api/orgs/${orgId}/agent`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
  }

  async function run(task: "posts" | "replies" | "both") {
    setBusy(task);
    setMsg("");
    setResult("");
    const res = await fetch(`/api/orgs/${orgId}/agent`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ task }),
    });
    const d = await res.json();
    setBusy("");
    if (!res.ok) return setMsg(d.error || "Agent run failed");
    const parts: string[] = [];
    if (d.posts) {
      parts.push(`Prepared ${d.posts.created} post(s)` + (d.posts.skipped?.length ? `, skipped ${d.posts.skipped.length} for safety` : ""));
    }
    if (d.replies) {
      parts.push(`Drafted ${d.replies.created} repl(ies)` + (d.replies.flagged ? `, flagged ${d.replies.flagged}` : ""));
    }
    setResult(parts.join(" · ") || "Nothing new to prepare.");
    load();
  }

  if (!data) return <p className="text-slate-400 text-sm">Loading…</p>;

  return (
    <div className="max-w-3xl">
      <h1 className="text-2xl font-bold">AI social media agent 🤖</h1>
      <p className="text-slate-500 text-sm mt-1">
        Your senior social media manager. It reads this company&apos;s library and prepares daily posts and replies
        in Saudi dialect — <strong>nothing is published until you approve it</strong>. It avoids anything political
        or against regulations.
      </p>

      {!data.configured && (
        <div className="mt-5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-sm p-3">
          The agent needs an AI key to think. Set <code className="bg-amber-100 px-1 rounded">ANTHROPIC_API_KEY</code> on
          the server to enable it. You can still set preferences below.
        </div>
      )}

      {/* Status */}
      <div className="grid grid-cols-3 gap-3 mt-6">
        <Link href={`/dashboard/${orgId}/approvals`} className="card p-4 hover:ring-2 hover:ring-brand-200">
          <div className="text-2xl font-bold">{data.status.pendingPosts}</div>
          <div className="text-sm text-slate-600">Posts awaiting approval</div>
        </Link>
        <Link href={`/dashboard/${orgId}/replies`} className="card p-4 hover:ring-2 hover:ring-brand-200">
          <div className="text-2xl font-bold">{data.status.pendingReplies}</div>
          <div className="text-sm text-slate-600">Replies awaiting approval</div>
        </Link>
        <div className="card p-4">
          <div className="text-2xl font-bold">{data.status.flaggedReplies}</div>
          <div className="text-sm text-slate-600">Flagged for safety</div>
        </div>
      </div>

      <a
        href={`/api/orgs/${orgId}/agent/report`}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-block mt-3 text-sm text-brand-700 hover:underline"
      >
        📑 Open this week&apos;s report (performance + reactions analysis) →
      </a>

      {/* Run now */}
      <div className="card p-5 mt-5">
        <h2 className="font-semibold text-sm">Run now</h2>
        <p className="text-xs text-slate-400 mt-0.5">
          {data.status.lastRunAt ? `Last run ${new Date(data.status.lastRunAt).toLocaleString()}` : "Hasn't run yet."}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className="btn-primary !py-1.5 text-sm" onClick={() => run("posts")} disabled={!data.configured || !!busy}>
            {busy === "posts" ? "Preparing…" : "✍️ Prepare today's posts"}
          </button>
          <button className="btn-secondary !py-1.5 text-sm" onClick={() => run("replies")} disabled={!data.configured || !!busy}>
            {busy === "replies" ? "Scanning…" : "💬 Draft replies to comments"}
          </button>
        </div>
        {result && <p className="mt-3 text-sm text-green-700">{result}</p>}
        {msg && <p className="mt-3 text-sm text-red-600">{msg}</p>}
      </div>

      {/* Settings */}
      <div className="card p-5 mt-5">
        <h2 className="font-semibold text-sm">Preferences</h2>

        <label className="flex items-center gap-2 mt-4 text-sm">
          <input
            type="checkbox"
            checked={data.settings.agentEnabled}
            onChange={(e) => saveSettings({ agentEnabled: e.target.checked })}
          />
          Run automatically every day (still only prepares drafts for your approval)
        </label>

        <div className="grid sm:grid-cols-2 gap-4 mt-4">
          <div>
            <label className="text-xs font-medium text-slate-500">Posts to prepare per run</label>
            <select
              className="input mt-1"
              value={data.settings.agentPostsPerDay}
              onChange={(e) => saveSettings({ agentPostsPerDay: Number(e.target.value) })}
            >
              {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          <div>
            <label className="text-xs font-medium text-slate-500">Writing style</label>
            <select
              className="input mt-1"
              value={data.settings.agentDialect}
              onChange={(e) => saveSettings({ agentDialect: e.target.value })}
            >
              <option value="saudi">Saudi dialect (اللهجة السعودية)</option>
              <option value="gulf">Gulf / Khaleeji</option>
              <option value="msa">Modern standard Arabic</option>
            </select>
          </div>
        </div>

        <div className="mt-4">
          <label className="text-xs font-medium text-slate-500">Extra voice guidance (optional)</label>
          <input
            className="input mt-1"
            placeholder="e.g. playful and youthful, lots of emojis; or formal and premium"
            defaultValue={data.settings.agentTone}
            onBlur={(e) => saveSettings({ agentTone: e.target.value })}
          />
        </div>
      </div>
    </div>
  );
}
