import { prisma } from "./db";
import { getSession, requireOrgAccess } from "./auth";

const STATE_TTL_MS = 15 * 60 * 1000;

/**
 * Validates and consumes an OAuth `state`. The caller must be logged in as the
 * same user who started the flow and still be an admin of that workspace,
 * otherwise someone could hand their consent link to another person and attach
 * that person's account to their own workspace.
 */
export async function consumeOAuthState(state: string, provider: string) {
  const saved = await prisma.oAuthState.findUnique({ where: { state } });
  if (!saved || saved.provider !== provider) return { error: "invalid_state" as const };
  // deleteMany so two concurrent callbacks can't both consume it.
  const used = await prisma.oAuthState.deleteMany({ where: { state } });
  if (used.count !== 1 || Date.now() - saved.createdAt.getTime() > STATE_TTL_MS) {
    return { error: "invalid_state" as const };
  }
  const session = await getSession();
  if (!session || !saved.userId || session.userId !== saved.userId) {
    return { error: "session_mismatch" as const };
  }
  try {
    await requireOrgAccess(session.userId, saved.organizationId, "admin");
  } catch {
    return { error: "session_mismatch" as const };
  }
  return { saved };
}
