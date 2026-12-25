import Anthropic from "@anthropic-ai/sdk";
import { prisma } from "./db";
import { isAiConfigured } from "./ai";
import { fetchInbox } from "./inbox";

/**
 * The AI social media agent.
 *
 * Acts like a senior social media manager + copywriter writing in the Saudi
 * dialect. It reads the company's content library (images, events, projects),
 * its activity and SEO keywords, and prepares:
 *   - daily draft posts  → saved as Posts (source="agent", pending_approval)
 *   - replies to customer comments → saved as ReplyDrafts (pending)
 *
 * NOTHING is ever published automatically. Every item waits for the owner's
 * approval. A safety filter makes the agent refuse (flag + skip) anything
 * political or that could break Saudi / government regulations.
 *
 * Gated by ANTHROPIC_API_KEY — callers get a graceful 501 when it's unset.
 */

const MODEL = process.env.AI_MODEL || "claude-opus-5-5";
const client = () => new Anthropic();

const DIALECT_HINT: Record<string, string> = {
  saudi:
    "Write in the warm, natural Saudi dialect (اللهجة السعودية) a top local brand would use on social — friendly, confident, not stiff MSA.",
  gulf: "Write in a natural Gulf (Khaleeji) Arabic dialect that feels local and friendly.",
  msa: "Write in clean, modern standard Arabic (فصحى مبسطة) that still feels warm and human.",
};

/**
 * The non-negotiable safety rules. The model must set "safe": false and give a
 * reason for anything that touches these — we then skip it instead of posting.
 */
const SAFETY_RULES =
  "SAFETY RULES (strict). Set \"safe\": false and explain briefly in \"reason\" for anything that: " +
  "touches politics, government, officials, or state affairs (praise or criticism); " +
  "could violate Saudi laws or regulations, or the platforms' policies; " +
  "gives religious rulings (fatwa) or touches sensitive religious matters; " +
  "makes medical, legal, or financial guarantees; " +
  "is hateful, discriminatory, defamatory, sexual, or otherwise inappropriate; " +
  "names competitors negatively or makes claims you cannot support. " +
  "When unsure, mark it unsafe. Everything else about the company's own products, " +
  "services, events and projects is fine.";

function extractJson(text: string): any {
  // Objects and arrays both possible; grab the outermost bracket pair.
  const firstObj = text.indexOf("{");
  const firstArr = text.indexOf("[");
  let start: number;
  let close: string;
  if (firstArr !== -1 && (firstObj === -1 || firstArr < firstObj)) {
    start = firstArr;
    close = "]";
  } else {
    start = firstObj;
    close = "}";
  }
  const end = text.lastIndexOf(close);
  if (start === -1 || end <= start) throw new Error("The agent returned an unexpected response. Please try again.");
  return JSON.parse(text.slice(start, end + 1));
}

async function callModel(system: string, user: string, maxTokens = 2000): Promise<string> {
  const res = await client().messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    system,
    messages: [{ role: "user", content: user }],
  });
  return res.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
}

// ---------- Daily draft posts ----------

export interface GeneratePostsResult {
  created: number;
  skipped: { body: string; reason: string }[];
  postIds: string[];
}

/** Pick a human to attribute agent posts to (owner preferred). */
async function agentAuthorId(organizationId: string): Promise<string | null> {
  const m =
    (await prisma.membership.findFirst({ where: { organizationId, role: "owner" } })) ||
    (await prisma.membership.findFirst({ where: { organizationId, role: "admin" } })) ||
    (await prisma.membership.findFirst({ where: { organizationId } }));
  return m?.userId ?? null;
}

export async function generateDailyPosts(
  organizationId: string,
  opts: { count?: number; socialAccountIds?: string[] } = {}
): Promise<GeneratePostsResult> {
  if (!isAiConfigured()) throw new Error("AI is not configured. Set ANTHROPIC_API_KEY in .env.");

  const org = await prisma.organization.findUnique({ where: { id: organizationId } });
  if (!org) throw new Error("Workspace not found");

  const authorId = await agentAuthorId(organizationId);
  if (!authorId) throw new Error("This workspace has no members to attribute posts to.");

  // Target accounts: the ones asked for, else every connected account.
  const accounts = await prisma.socialAccount.findMany({
    where: {
      organizationId,
      status: "connected",
      ...(opts.socialAccountIds?.length ? { id: { in: opts.socialAccountIds } } : {}),
    },
  });
  if (accounts.length === 0) throw new Error("Connect at least one social account first.");

  // Library context: recent events/projects (text) + available images.
  const library = await prisma.mediaAsset.findMany({
    where: { organizationId },
    orderBy: { createdAt: "desc" },
    take: 60,
  });
  const stories = library
    .filter((m) => m.kind === "event" || m.kind === "project")
    .slice(0, 15)
    .map((m) => `- [${m.kind}] ${m.title || "(untitled)"}${m.eventDate ? ` (${m.eventDate.toISOString().slice(0, 10)})` : ""}: ${m.description || ""}`)
    .join("\n");
  const images = library.filter((m) => (m.kind === "image" || m.kind === "video") && m.url).slice(0, 25);
  const imageList = images
    .map((m, i) => `${i + 1}. "${m.title || m.fileName || m.url}"`)
    .join("\n");

  const count = Math.max(1, Math.min(opts.count ?? org.agentPostsPerDay ?? 2, 6));
  const keywords = org.seoKeywords ? safeKeywords(org.seoKeywords) : "";

  const system =
    "You are a senior social media manager and copywriter for the brand below, writing for the Saudi/Gulf market. " +
    (DIALECT_HINT[org.agentDialect] || DIALECT_HINT.saudi) +
    (org.agentTone ? ` Extra voice guidance: ${org.agentTone}.` : "") +
    " Create scroll-stopping, on-brand posts that sound human — hooks, a clear idea, a light call to action, and 2-5 relevant hashtags. " +
    "Vary the angle across posts (promotion, tip, story, behind-the-scenes, question). " +
    SAFETY_RULES +
    ' Return ONLY a JSON array. Each item: {"body": string (the full post text, ready to publish), ' +
    '"imageRef": number|null (the number of a library image/video that fits, or null), ' +
    '"safe": boolean, "reason": string (empty when safe)}.';

  const user =
    `Brand: ${org.name}\n` +
    `Activity: ${org.industry || "(not set)"}\n` +
    (keywords ? `Keywords to weave in naturally where they fit: ${keywords}\n` : "") +
    `\nCompany events & projects to draw on:\n${stories || "(none provided — write general on-brand posts about the activity)"}\n` +
    `\nAvailable library images/videos (reference by number):\n${imageList || "(none)"}\n` +
    `\nWrite ${count} distinct posts now.`;

  const text = await callModel(system, user, 2500);
  let arr: any[];
  try {
    const parsed = extractJson(text);
    arr = Array.isArray(parsed) ? parsed : parsed.posts || [];
  } catch {
    throw new Error("The agent returned an unexpected response. Please try again.");
  }

  const result: GeneratePostsResult = { created: 0, skipped: [], postIds: [] };

  for (const item of arr) {
    const body = typeof item?.body === "string" ? item.body.trim() : "";
    if (!body) continue;
    if (item?.safe === false) {
      result.skipped.push({ body: body.slice(0, 120), reason: String(item?.reason || "flagged by safety filter") });
      continue;
    }
    // Resolve an image reference to a real library URL.
    const ref = Number(item?.imageRef);
    const chosen = Number.isInteger(ref) && ref >= 1 && ref <= images.length ? images[ref - 1] : null;
    const mediaUrls = chosen?.url ? [chosen.url] : [];

    const post = await prisma.post.create({
      data: {
        body,
        mediaUrls: JSON.stringify(mediaUrls),
        source: "agent",
        status: "pending_approval",
        organizationId,
        authorId,
        targets: { create: accounts.map((a) => ({ socialAccountId: a.id })) },
      },
    });
    await prisma.approvalEvent.create({
      data: { postId: post.id, actorId: authorId, action: "submitted", note: "Prepared by the AI agent" },
    });
    result.created++;
    result.postIds.push(post.id);
  }

  await prisma.organization.update({
    where: { id: organizationId },
    data: { agentLastRunAt: new Date() },
  });
  return result;
}

function safeKeywords(json: string): string {
  try {
    const k = JSON.parse(json);
    const all = [...(k.primary || []), ...(k.longTail || []), ...(k.local || [])];
    return all.filter((x) => typeof x === "string").slice(0, 12).join(", ");
  } catch {
    return "";
  }
}

// ---------- Reply drafts ----------

export interface GenerateRepliesResult {
  created: number;
  skipped: number;
  flagged: number;
}

export async function generateReplyDrafts(organizationId: string, limit = 10): Promise<GenerateRepliesResult> {
  if (!isAiConfigured()) throw new Error("AI is not configured. Set ANTHROPIC_API_KEY in .env.");

  const org = await prisma.organization.findUnique({ where: { id: organizationId } });
  if (!org) throw new Error("Workspace not found");

  const inbox = await fetchInbox(organizationId, limit);
  const result: GenerateRepliesResult = { created: 0, skipped: 0, flagged: 0 };
  if (inbox.length === 0) return result;

  // Skip comments we've already drafted a reply for.
  const existing = await prisma.replyDraft.findMany({
    where: { organizationId, externalCommentId: { in: inbox.map((c) => c.commentId) } },
    select: { externalCommentId: true },
  });
  const seen = new Set(existing.map((e) => e.externalCommentId));
  const fresh = inbox.filter((c) => !seen.has(c.commentId));
  if (fresh.length === 0) return result;

  const system =
    "You are a senior community manager for the brand below, replying to customers in the Saudi/Gulf market. " +
    (DIALECT_HINT[org.agentDialect] || DIALECT_HINT.saudi) +
    (org.agentTone ? ` Extra voice guidance: ${org.agentTone}.` : "") +
    " Write short, warm, genuinely helpful replies (1-2 sentences). Thank them, answer the question or acknowledge the feedback, " +
    "and keep the brand's friendly tone. Never invent prices, dates, or promises you can't back. " +
    SAFETY_RULES +
    ' Return ONLY a JSON array, one item per comment IN THE SAME ORDER: ' +
    '{"reply": string, "safe": boolean, "reason": string}.';

  const user =
    `Brand: ${org.name}\nActivity: ${org.industry || "(not set)"}\n\nComments to reply to (in order):\n` +
    fresh.map((c, i) => `${i + 1}. From ${c.from} on a post ("${c.postBody.slice(0, 60)}"): ${c.text}`).join("\n");

  const text = await callModel(system, user, 2000);
  let arr: any[];
  try {
    const parsed = extractJson(text);
    arr = Array.isArray(parsed) ? parsed : parsed.replies || [];
  } catch {
    throw new Error("The agent returned an unexpected response. Please try again.");
  }

  for (let i = 0; i < fresh.length; i++) {
    const c = fresh[i];
    const item = arr[i] || {};
    const reply = typeof item?.reply === "string" ? item.reply.trim() : "";
    const unsafe = item?.safe === false || !reply;
    try {
      await prisma.replyDraft.create({
        data: {
          organizationId,
          provider: c.provider,
          socialAccountId: c.accountId,
          externalCommentId: c.commentId,
          commentFrom: c.from,
          commentText: c.text,
          postId: c.postId,
          suggestedReply: reply || "",
          status: unsafe ? "skipped" : "pending",
          flagged: unsafe,
          flagReason: unsafe ? String(item?.reason || "flagged by safety filter") : null,
        },
      });
      if (unsafe) result.flagged++;
      else result.created++;
    } catch {
      // Unique conflict (already drafted in a parallel run) — ignore.
      result.skipped++;
    }
  }
  return result;
}
