/**
 * Standalone scheduler worker.
 * Run with: npm run worker
 * - Checks for due scheduled posts every 60 seconds and publishes them.
 * - Syncs account analytics (followers / reach / engagement) every 12 hours.
 * In production you can instead call GET /api/cron/publish and
 * GET /api/cron/metrics from any cron service with the CRON_SECRET.
 */
import { publishDuePosts } from "../src/lib/publisher";
import { syncAllMetrics } from "../src/lib/metrics";
import { refreshIdleTokens } from "../src/lib/tokens";
import { prisma } from "../src/lib/db";
import { sendReportEmail, sendMail, isMailConfigured } from "../src/lib/mail";
import { isAiConfigured } from "../src/lib/ai";
import { generateDailyPosts, generateReplyDrafts } from "../src/lib/agent";
import { buildAgentWeekly, renderAgentWeeklyHtml } from "../src/lib/agentReport";

const INTERVAL_MS = 60_000;
const METRICS_INTERVAL_MS = 12 * 60 * 60 * 1000;
const REPORTS_INTERVAL_MS = 24 * 60 * 60 * 1000;
const AGENT_INTERVAL_MS = 24 * 60 * 60 * 1000;

async function tick() {
  try {
    const results = await publishDuePosts();
    if (results.length > 0) {
      console.log(`[worker] ${new Date().toISOString()} published:`, results);
    }
  } catch (err) {
    console.error("[worker] error:", err);
  }
}

async function metricsTick() {
  try {
    const r = await syncAllMetrics();
    console.log(`[worker] ${new Date().toISOString()} metrics synced:`, r);
  } catch (err) {
    console.error("[worker] metrics error:", err);
  }
}

async function tokensTick() {
  try {
    const r = await refreshIdleTokens();
    console.log(`[worker] ${new Date().toISOString()} tokens checked:`, r);
  } catch (err) {
    console.error("[worker] tokens error:", err);
  }
}

async function reportsTick() {
  if (!isMailConfigured()) return;
  try {
    const orgs = await prisma.organization.findMany({
      where: { reportFrequency: { in: ["weekly", "monthly"] }, reportEmail: { not: null } },
    });
    const now = Date.now();
    for (const org of orgs) {
      const minGapMs = (org.reportFrequency === "weekly" ? 7 : 28) * 86400e3;
      const last = org.reportLastSentAt?.getTime() ?? 0;
      if (now - last < minGapMs - 12 * 3600e3) continue;
      try {
        // When the agent is on, send the richer agent weekly report (activity
        // + AI analysis); otherwise the standard performance report.
        if (org.agentEnabled && org.reportEmail) {
          const weekly = await buildAgentWeekly(org.id);
          if (weekly) {
            await sendMail(org.reportEmail, `${org.name} — weekly social report`, renderAgentWeeklyHtml(weekly));
            await prisma.organization.update({ where: { id: org.id }, data: { reportLastSentAt: new Date() } });
          }
        } else {
          await sendReportEmail(org.id, org.reportFrequency === "weekly" ? 7 : 30);
        }
        console.log(`[worker] report sent: ${org.name}`);
      } catch (err: any) {
        console.error(`[worker] report error (${org.name}):`, err?.message || err);
      }
    }
  } catch (err) {
    console.error("[worker] reports error:", err);
  }
}

// Daily: for every workspace that turned the agent on, prepare draft posts and
// reply drafts for the owner to approve. Never publishes anything.
async function agentTick() {
  if (!isAiConfigured()) return;
  try {
    const orgs = await prisma.organization.findMany({ where: { agentEnabled: true } });
    for (const org of orgs) {
      try {
        const posts = await generateDailyPosts(org.id).catch((e) => ({ error: String(e?.message || e) }));
        const replies = await generateReplyDrafts(org.id).catch((e) => ({ error: String(e?.message || e) }));
        console.log(`[worker] agent run (${org.name}):`, { posts, replies });
      } catch (err: any) {
        console.error(`[worker] agent error (${org.name}):`, err?.message || err);
      }
    }
  } catch (err) {
    console.error("[worker] agent tick error:", err);
  }
}

console.log("[worker] Bassir Social Pro scheduler started (publish 60s · metrics 12h · reports/agent 24h)");
tick();
metricsTick();
reportsTick();
tokensTick();
agentTick();
setInterval(tokensTick, 6 * 60 * 60 * 1000);
setInterval(tick, INTERVAL_MS);
setInterval(metricsTick, METRICS_INTERVAL_MS);
setInterval(reportsTick, REPORTS_INTERVAL_MS);
setInterval(agentTick, AGENT_INTERVAL_MS);
