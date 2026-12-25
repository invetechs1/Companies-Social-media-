import Anthropic from "@anthropic-ai/sdk";
import { prisma } from "./db";
import { buildReportData, renderReportHtml, ReportData } from "./report";
import { isAiConfigured } from "./ai";

/**
 * The agent's weekly report for one company: the standard performance report
 * (last 7 days) plus an agent-activity section (posts the agent prepared and
 * that got published, replies posted) and a short AI-written analysis of the
 * week's reactions with recommendations. Gracefully drops the AI narrative
 * when no API key is set.
 */

const MODEL = process.env.AI_MODEL || "claude-opus-5-5";

export interface AgentWeekly {
  report: ReportData;
  agentPostsPublished: number;
  repliesPosted: number;
  recentComments: string[];
  narrative: string; // AI analysis (or a plain fallback)
}

export async function buildAgentWeekly(organizationId: string): Promise<AgentWeekly | null> {
  const report = await buildReportData(organizationId, 7);
  if (!report) return null;

  const since = new Date(Date.now() - 7 * 86400e3);

  const [agentPostsPublished, repliesPosted, comments] = await Promise.all([
    prisma.post.count({
      where: { organizationId, source: "agent", status: "published", publishedAt: { gte: since } },
    }),
    prisma.replyDraft.count({
      where: { organizationId, status: "posted", updatedAt: { gte: since } },
    }),
    prisma.replyDraft.findMany({
      where: { organizationId, createdAt: { gte: since } },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: { commentText: true },
    }),
  ]);
  const recentComments = comments.map((c) => c.commentText).filter(Boolean);

  const narrative = await buildNarrative(report, recentComments, agentPostsPublished, repliesPosted);

  return { report, agentPostsPublished, repliesPosted, recentComments, narrative };
}

async function buildNarrative(
  report: ReportData,
  comments: string[],
  agentPosts: number,
  replies: number
): Promise<string> {
  if (!isAiConfigured()) {
    return (
      `This week ${report.totals.published} post(s) went out across ${report.accounts.length} account(s), ` +
      `with ${report.totals.engagements.toLocaleString()} engagements and a follower change of ` +
      `${report.totals.followerDelta >= 0 ? "+" : ""}${report.totals.followerDelta}. ` +
      `The agent prepared content that led to ${agentPosts} published post(s) and posted ${replies} approved repl(ies).`
    );
  }
  try {
    const system =
      "You are a senior social media manager writing a short, concrete weekly summary for a business owner in the Gulf market. " +
      "2-4 short paragraphs, plain and practical. Note what worked, how audiences reacted, and 2-3 specific recommendations for next week. " +
      "Avoid politics and anything sensitive. You may write in Arabic if that suits the brand; otherwise English.";
    const user =
      `Brand: ${report.org.name}\n` +
      `Window: last ${report.periodDays} days\n` +
      `Posts published: ${report.totals.published} (agent-prepared: ${agentPosts})\n` +
      `Impressions: ${report.totals.impressions}, Engagements: ${report.totals.engagements}, ` +
      `Follower change: ${report.totals.followerDelta}\n` +
      `Approved replies posted: ${replies}\n` +
      (comments.length ? `Recent customer comments:\n- ${comments.slice(0, 15).join("\n- ")}` : "No comments captured this week.");
    const res = await new Anthropic().messages.create({
      model: MODEL,
      max_tokens: 800,
      system,
      messages: [{ role: "user", content: user }],
    });
    const text = res.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("")
      .trim();
    return text || "Weekly summary unavailable.";
  } catch {
    return "Weekly summary unavailable (the AI service did not respond).";
  }
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

/** Standard report HTML with an agent-activity + analysis block injected. */
export function renderAgentWeeklyHtml(w: AgentWeekly): string {
  const base = renderReportHtml(w.report);
  const c = w.report.org.brandColor;
  const block = `
    <div style="max-width:680px;margin:0 auto;padding:0 24px 24px">
      <div style="background:#fff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;padding:22px 28px">
        <div style="font-size:16px;font-weight:800;color:${c}">🤖 Agent activity &amp; analysis</div>
        <table width="100%" cellspacing="8" cellpadding="0" style="border-collapse:separate;margin-top:12px"><tr>
          <td style="padding:14px 16px;background:#f8fafc;border-radius:10px">
            <div style="font-size:22px;font-weight:800;color:#0f172a">${w.agentPostsPublished}</div>
            <div style="font-size:12px;color:#64748b">Agent posts published</div></td>
          <td style="padding:14px 16px;background:#f8fafc;border-radius:10px">
            <div style="font-size:22px;font-weight:800;color:#0f172a">${w.repliesPosted}</div>
            <div style="font-size:12px;color:#64748b">Approved replies posted</div></td>
          <td style="padding:14px 16px;background:#f8fafc;border-radius:10px">
            <div style="font-size:22px;font-weight:800;color:#0f172a">${w.recentComments.length}</div>
            <div style="font-size:12px;color:#64748b">Comments this week</div></td>
        </tr></table>
        <div style="margin-top:16px;font-size:13px;line-height:1.7;color:#334155;white-space:pre-wrap">${esc(w.narrative)}</div>
      </div>
    </div>`;
  // Inject before the closing body tag.
  return base.replace("</body>", `${block}</body>`);
}
