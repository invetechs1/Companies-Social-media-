import { prisma } from "./db";
import { getProvider } from "./providers";

/**
 * Social token lifecycle: refresh before expiry, never let two processes spend
 * the same rotating refresh token, and only ask the user to reconnect when the
 * platform really rejected the credentials.
 */

const REFRESH_BUFFER_MS = 5 * 60 * 1000;
const LOCK_STALE_MS = 60 * 1000;
const WAIT_STEP_MS = 500;
const WAIT_STEPS = 60;

/**
 * True only when the platform says the credentials are no longer valid. Rate
 * limits, unpaid API credits, bad media and missing features are NOT auth
 * errors and must not ask the user to reconnect.
 */
export function isAuthError(err: unknown): boolean {
  const m = String((err as any)?.message || err);
  return /"(status|code)"\s*:\s*401\b|"code"\s*:\s*190\b|invalid_grant|invalid_token|access_token_invalid|EXPIRED_ACCESS_TOKEN|REVOKED_ACCESS_TOKEN|Value passed for the token was invalid|token used in the request has expired/i.test(m);
}

/** Flags the account for reconnection if (and only if) the error is an auth failure. */
export async function markIfAuthError(accountId: string, err: unknown): Promise<boolean> {
  if (!isAuthError(err)) return false;
  await prisma.socialAccount.updateMany({ where: { id: accountId }, data: { status: "expired" } });
  return true;
}

function isExpiring(expiresAt: Date | null): boolean {
  return !expiresAt || expiresAt.getTime() - Date.now() < REFRESH_BUFFER_MS;
}

/**
 * Returns a usable access token, refreshing it when needed. Always re-reads the
 * account: the copy the caller holds may carry an already-rotated refresh token.
 * A DB lock serialises refreshes across the web server and the worker.
 */
export async function ensureFreshAccessToken(account: { id: string }): Promise<string> {
  for (let step = 0; step < WAIT_STEPS; step++) {
    const current = await prisma.socialAccount.findUnique({ where: { id: account.id } });
    if (!current) throw new Error("Account not found");
    const provider = getProvider(current.provider);
    if (!provider.refresh || !current.refreshToken || !isExpiring(current.tokenExpiresAt)) {
      return current.accessToken;
    }

    const claim = await prisma.socialAccount.updateMany({
      where: {
        id: current.id,
        refreshToken: current.refreshToken, // nobody rotated it since we read it
        OR: [{ refreshLockedAt: null }, { refreshLockedAt: { lt: new Date(Date.now() - LOCK_STALE_MS) } }],
      },
      data: { refreshLockedAt: new Date() },
    });
    if (claim.count === 0) {
      // Someone else is refreshing this account; wait and re-read.
      await new Promise((r) => setTimeout(r, WAIT_STEP_MS));
      continue;
    }

    try {
      const result = await provider.refresh(current.refreshToken);
      await prisma.socialAccount.update({
        where: { id: current.id },
        data: {
          accessToken: result.accessToken,
          refreshToken: result.refreshToken ?? current.refreshToken,
          tokenExpiresAt: result.tokenExpiresAt ?? null,
          status: "connected",
          refreshLockedAt: null,
        },
      });
      return result.accessToken;
    } catch (err) {
      await prisma.socialAccount.updateMany({ where: { id: current.id }, data: { refreshLockedAt: null } });
      await markIfAuthError(current.id, err);
      throw err;
    }
  }
  throw new Error("Timed out waiting for the account token to refresh. Please try again.");
}

/** Keeps refresh-token chains alive for accounts that have been idle. */
export async function refreshIdleTokens() {
  const accounts = await prisma.socialAccount.findMany({
    where: { refreshToken: { not: null }, status: { not: "expired" } },
    select: { id: true, provider: true, displayName: true },
  });
  let ok = 0;
  let failed = 0;
  for (const a of accounts) {
    try {
      await ensureFreshAccessToken(a);
      ok++;
    } catch (err: any) {
      failed++;
      console.error(`[tokens] ${a.provider}/${a.displayName}:`, err?.message || err);
    }
  }
  return { total: accounts.length, ok, failed };
}
