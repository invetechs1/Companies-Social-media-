import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { withAuth, requireOrgAccess } from "@/lib/api";

export async function GET(_req: NextRequest, { params }: { params: { orgId: string } }) {
  return withAuth(async (session) => {
    const membership = await requireOrgAccess(session.userId, params.orgId);
    // Connecting/disconnecting accounts needs admin or owner (super admins pass as owner).
    const canManage = membership.role === "admin" || membership.role === "owner";
    const rows = await prisma.socialAccount.findMany({
      where: { organizationId: params.orgId },
      select: {
        id: true, provider: true, externalId: true, displayName: true,
        avatarUrl: true, status: true, createdAt: true,
        tokenExpiresAt: true, refreshToken: true,
      },
      orderBy: { createdAt: "asc" },
    });
    // Accounts with a refresh token renew themselves; the others really do end
    // on their expiry date, so warn ahead of time. Tokens never leave the server.
    const accounts = rows.map(({ refreshToken, tokenExpiresAt, ...a }) => {
      const expiresInDays =
        !refreshToken && tokenExpiresAt
          ? Math.ceil((tokenExpiresAt.getTime() - Date.now()) / 86400e3)
          : null;
      const needsReconnect = a.status === "expired" || (expiresInDays !== null && expiresInDays <= 0);
      return { ...a, expiresInDays, needsReconnect };
    });
    return NextResponse.json({ accounts, canManage });
  });
}
