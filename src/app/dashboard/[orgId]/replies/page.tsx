"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";

type Draft = {
  id: string;
  provider: string;
  commentFrom: string;
  commentText: string;
  suggestedReply: string;
  status: string;
  flagged: boolean;
  flagReason: string | null;
  errorMessage: string | null;
  createdAt: string;
};

const ICON: Record<string, string> = { facebook: "📘", instagram: "📸" };

export default function RepliesPage() {
  const { orgId } = useParams<{ orgId: string }>();
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    const d = await (await fetch(`/api/orgs/${orgId}/replies`)).json();
    setDrafts(d.drafts || []);
  }, [orgId]);

  useEffect(() => { load(); }, [load]);

  async function scan() {
    setBusy("scan");
    setMsg("");
    const res = await fetch(`/api/orgs/${orgId}/replies`, { method: "POST" });
    const d = await res.json();
    setBusy("");
    if (!res.ok) return setMsg(d.error || "Could not draft replies");
    setMsg(`Drafted ${d.result?.created ?? 0} reply(ies)` + (d.result?.flagged ? `, flagged ${d.result.flagged}` : ""));
    load();
  }

  async function act(id: string, action: "approve" | "reject") {
    setBusy(id);
    setMsg("");
    const res = await fetch(`/api/orgs/${orgId}/replies/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, text: edits[id] }),
    });
    const d = await res.json();
    setBusy("");
    if (!res.ok) return setMsg(d.error || "Action failed");
    load();
  }

  const pending = drafts.filter((d) => d.status === "pending");
  const flagged = drafts.filter((d) => d.status === "skipped");
  const done = drafts.filter((d) => ["posted", "rejected", "failed"].includes(d.status));

  return (
    <div className="max-w-3xl">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold">Reply approvals 💬</h1>
          <p className="text-slate-500 text-sm mt-1">
            The agent drafted these replies to customer comments. Edit if you like, then approve to post them.
          </p>
        </div>
        <button className="btn-primary" onClick={scan} disabled={!!busy}>
          {busy === "scan" ? "Scanning…" : "🔄 Scan comments"}
        </button>
      </div>
      {msg && <p className="mt-3 text-sm text-slate-700">{msg}</p>}

      {pending.length === 0 && flagged.length === 0 && (
        <div className="card p-8 text-center text-sm text-slate-500 mt-6">
          No reply drafts yet. Hit “Scan comments” — the agent reads recent comments on your published posts and
          prepares replies for your approval.
        </div>
      )}

      {pending.map((d) => (
        <div key={d.id} className="card p-5 mt-4">
          <div className="text-xs text-slate-400">{ICON[d.provider] || ""} comment from <strong>{d.commentFrom}</strong></div>
          <div className="mt-1 rounded-lg bg-slate-50 border border-slate-200 p-3 text-sm text-slate-700">{d.commentText}</div>
          <label className="text-xs font-medium text-slate-500 mt-3 block">Suggested reply</label>
          <textarea
            className="input mt-1 min-h-[70px]"
            defaultValue={d.suggestedReply}
            onChange={(e) => setEdits({ ...edits, [d.id]: e.target.value })}
          />
          <div className="mt-2 flex gap-2">
            <button className="btn-primary !py-1.5 text-sm" onClick={() => act(d.id, "approve")} disabled={busy === d.id}>
              {busy === d.id ? "Posting…" : "✓ Approve & post"}
            </button>
            <button className="btn-secondary !py-1.5 text-sm" onClick={() => act(d.id, "reject")} disabled={busy === d.id}>
              Reject
            </button>
          </div>
        </div>
      ))}

      {flagged.length > 0 && (
        <>
          <h2 className="font-semibold mt-8 mb-2 text-sm text-amber-700">⚠️ Skipped for safety</h2>
          {flagged.map((d) => (
            <div key={d.id} className="card p-4 mt-2 border-amber-200">
              <div className="text-xs text-slate-400">{ICON[d.provider] || ""} from <strong>{d.commentFrom}</strong></div>
              <div className="mt-1 text-sm text-slate-700">{d.commentText}</div>
              <div className="mt-2 text-xs text-amber-700">Not drafted: {d.flagReason || "flagged by the safety filter"}</div>
              <button className="text-xs text-slate-400 mt-2" onClick={() => act(d.id, "reject")}>Dismiss</button>
            </div>
          ))}
        </>
      )}

      {done.length > 0 && (
        <>
          <h2 className="font-semibold mt-8 mb-2 text-sm text-slate-500">History</h2>
          {done.map((d) => (
            <div key={d.id} className="card p-3 mt-2 text-sm">
              <span className="text-xs text-slate-400">{ICON[d.provider] || ""} {d.commentFrom} · </span>
              <span className={d.status === "posted" ? "text-green-700" : d.status === "failed" ? "text-red-600" : "text-slate-400"}>
                {d.status}
              </span>
              <div className="text-slate-600 mt-0.5">{d.suggestedReply}</div>
              {d.errorMessage && <div className="text-xs text-red-500 mt-0.5">{d.errorMessage}</div>}
            </div>
          ))}
        </>
      )}
    </div>
  );
}
