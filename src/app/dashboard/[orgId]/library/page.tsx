"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";

type Item = {
  id: string;
  kind: "image" | "video" | "event" | "project";
  title: string | null;
  description: string | null;
  eventDate: string | null;
  url: string | null;
  fileName: string | null;
  mimeType: string | null;
  sizeBytes: number;
  createdAt: string;
};

export default function LibraryPage() {
  const { orgId } = useParams<{ orgId: string }>();
  const [items, setItems] = useState<Item[]>([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState<{ kind: "event" | "project"; title: string; description: string; eventDate: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const d = await (await fetch(`/api/orgs/${orgId}/library`)).json();
    setItems(d.items || []);
  }, [orgId]);

  useEffect(() => { load(); }, [load]);

  async function upload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError("");
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch(`/api/orgs/${orgId}/media`, { method: "POST", body: fd });
    setUploading(false);
    e.target.value = "";
    if (!res.ok) return setError((await res.json()).error || "Upload failed");
    load();
  }

  async function saveEntry() {
    if (!form) return;
    setSaving(true);
    setError("");
    const res = await fetch(`/api/orgs/${orgId}/library`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: form.kind,
        title: form.title,
        description: form.description,
        eventDate: form.eventDate ? new Date(form.eventDate).toISOString() : null,
      }),
    });
    setSaving(false);
    if (!res.ok) return setError((await res.json()).error || "Could not save");
    setForm(null);
    load();
  }

  async function remove(id: string) {
    if (!confirm("Delete this item from the library?")) return;
    await fetch(`/api/orgs/${orgId}/library/${id}`, { method: "DELETE" });
    load();
  }

  const media = items.filter((i) => i.kind === "image" || i.kind === "video");
  const events = items.filter((i) => i.kind === "event");
  const projects = items.filter((i) => i.kind === "project");

  return (
    <div className="max-w-5xl">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold">Content library</h1>
          <p className="text-slate-500 text-sm mt-1">
            Everything the AI agent draws on for this company — images, videos, events and projects.
          </p>
        </div>
        <div className="flex gap-2">
          <button className="btn-secondary" onClick={() => setForm({ kind: "event", title: "", description: "", eventDate: "" })}>
            ➕ Event
          </button>
          <button className="btn-secondary" onClick={() => setForm({ kind: "project", title: "", description: "", eventDate: "" })}>
            ➕ Project
          </button>
          <label className="btn-primary cursor-pointer">
            {uploading ? "Uploading…" : "⬆️ Upload media"}
            <input type="file" className="hidden" accept="image/*,video/*" onChange={upload} disabled={uploading} />
          </label>
        </div>
      </div>
      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}

      {form && (
        <div className="card p-5 mt-5">
          <h2 className="font-semibold text-sm capitalize">New {form.kind}</h2>
          <input
            className="input mt-3"
            placeholder={form.kind === "event" ? "Event name (e.g. Riyadh Season booth)" : "Project name (e.g. New villa in Al Narjis)"}
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
          />
          <textarea
            className="input mt-3 min-h-[90px]"
            placeholder="Describe it in a few lines — the story, what's special, any offer. The agent uses this to write posts."
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
          <label className="text-xs text-slate-500 mt-3 block">Date (optional)</label>
          <input
            type="date"
            className="input mt-1 max-w-[200px]"
            value={form.eventDate}
            onChange={(e) => setForm({ ...form, eventDate: e.target.value })}
          />
          <div className="mt-3 flex gap-2">
            <button className="btn-primary !py-1.5 text-sm" onClick={saveEntry} disabled={saving}>
              {saving ? "Saving…" : "Save"}
            </button>
            <button className="btn-secondary !py-1.5 text-sm" onClick={() => setForm(null)}>Cancel</button>
          </div>
        </div>
      )}

      {/* Media */}
      <h2 className="font-semibold mt-8 mb-3">🖼️ Images & videos</h2>
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-4">
        {media.length === 0 && (
          <div className="col-span-full card p-6 text-center text-sm text-slate-500">
            No media yet. Upload images and videos the agent can attach to posts.
          </div>
        )}
        {media.map((m) => (
          <div key={m.id} className="card overflow-hidden group relative">
            {m.mimeType?.startsWith("image/") && m.url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={m.url} alt={m.fileName || ""} className="h-32 w-full object-cover" />
            ) : (
              <div className="h-32 w-full grid place-items-center bg-slate-900 text-white text-3xl">🎬</div>
            )}
            <div className="p-2 text-xs">
              <div className="truncate font-medium">{m.fileName}</div>
              <div className="text-slate-400">{(m.sizeBytes / 1024 / 1024).toFixed(1)} MB</div>
            </div>
            <button
              onClick={() => remove(m.id)}
              className="absolute top-1 right-1 bg-white/90 rounded px-1.5 py-0.5 text-xs opacity-0 group-hover:opacity-100 text-red-600"
            >
              Delete
            </button>
          </div>
        ))}
      </div>

      {/* Events & projects */}
      {[{ label: "📅 Events", list: events }, { label: "🏗️ Projects", list: projects }].map(({ label, list }) => (
        <div key={label}>
          <h2 className="font-semibold mt-8 mb-3">{label}</h2>
          <div className="space-y-3">
            {list.length === 0 && (
              <div className="card p-6 text-center text-sm text-slate-500">
                None yet. Add {label.split(" ")[1]?.toLowerCase()} so the agent has stories to post about.
              </div>
            )}
            {list.map((e) => (
              <div key={e.id} className="card p-4 flex items-start justify-between gap-3">
                <div>
                  <div className="font-medium text-sm">{e.title}</div>
                  {e.eventDate && (
                    <div className="text-xs text-slate-400 mt-0.5">{new Date(e.eventDate).toLocaleDateString()}</div>
                  )}
                  <p className="text-sm text-slate-600 mt-1 whitespace-pre-wrap">{e.description}</p>
                </div>
                <button onClick={() => remove(e.id)} className="text-xs text-red-600 shrink-0">Delete</button>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
