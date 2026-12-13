"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";

type Keywords = {
  primary: string[];
  longTail: string[];
  local: string[];
  hashtags: string[];
  contentIdeas: string[];
};

const SECTIONS: { key: keyof Keywords; label: string; hint: string }[] = [
  { key: "primary", label: "Primary keywords", hint: "Core terms people search for" },
  { key: "longTail", label: "Long-tail phrases", hint: "Buyer-intent, lower competition" },
  { key: "local", label: "Local variants", hint: "Location / geo targeted" },
  { key: "hashtags", label: "Social hashtags", hint: "For posts on social" },
  { key: "contentIdeas", label: "Content ideas", hint: "Posts / blog topics to target these" },
];

export default function SeoPage() {
  const { orgId } = useParams<{ orgId: string }>();
  const [industry, setIndustry] = useState("");
  const [keywords, setKeywords] = useState<Keywords | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");

  const load = useCallback(async () => {
    const d = await (await fetch(`/api/orgs/${orgId}/seo/keywords`)).json();
    if (d.industry) setIndustry(d.industry);
    if (d.keywords) setKeywords(d.keywords);
  }, [orgId]);

  useEffect(() => { load(); }, [load]);

  async function generate() {
    setError("");
    if (industry.trim().length < 2) return setError("Describe the company's activity first.");
    setBusy(true);
    const res = await fetch(`/api/orgs/${orgId}/seo/keywords`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ industry }),
    });
    const d = await res.json();
    setBusy(false);
    if (!res.ok) return setError(d.error || "Generation failed");
    setKeywords(d.keywords);
  }

  function copy(list: string[], label: string) {
    navigator.clipboard?.writeText(list.join(label === "Social hashtags" ? " " : ", "));
    setCopied(label);
    setTimeout(() => setCopied(""), 1500);
  }

  return (
    <div className="max-w-3xl">
      <h1 className="text-2xl font-bold">SEO keywords</h1>
      <p className="text-slate-500 text-sm mt-1">
        Let AI build supporting keywords for this company based on its activity — use them in posts,
        captions, your website and link-in-bio to improve discoverability.
      </p>

      <div className="card p-5 mt-6">
        <label className="text-sm font-semibold text-slate-700">Company activity</label>
        <textarea
          className="input mt-2 min-h-[80px]"
          placeholder="e.g. Online fashion store for women's abayas and modest wear, ships across the Gulf"
          value={industry}
          onChange={(e) => setIndustry(e.target.value)}
        />
        <div className="mt-3 flex items-center gap-3">
          <button className="btn-primary" onClick={generate} disabled={busy}>
            {busy ? "Generating…" : keywords ? "Regenerate keywords" : "✨ Generate keywords"}
          </button>
          {error && <span className="text-sm text-red-600">{error}</span>}
        </div>
      </div>

      {keywords && (
        <div className="mt-4 space-y-4">
          {SECTIONS.map(({ key, label, hint }) => {
            const list = keywords[key] || [];
            if (list.length === 0) return null;
            return (
              <div key={key} className="card p-5">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="font-semibold text-sm">{label}</h2>
                    <p className="text-xs text-slate-400">{hint}</p>
                  </div>
                  <button className="btn-secondary !py-1 text-xs" onClick={() => copy(list, label)}>
                    {copied === label ? "Copied ✓" : "Copy"}
                  </button>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {list.map((k, i) => (
                    <span key={i} className="badge bg-slate-100 text-slate-700 border border-slate-200">
                      {k}
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
