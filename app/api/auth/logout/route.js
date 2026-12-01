/**
 * POST /api/auth/logout
 *
 * Revokes the whole refresh family, not just the presented token, so signing
 * out really does end the session everywhere it was rotated to.
 */

import { prisma } from '@/lib/db';
import {
  sha256,
  AUTH_COOKIE,
  REFRESH_COOKIE,
  clearedCookieOptions,
} from '@/lib/auth';
import { ok } from '@/lib/json';

export async function POST(request) {
  const presented = request.cookies.get(REFRESH_COOKIE)?.value;

  if (presented) {
    try {
      const stored = await prisma.refreshToken.findUnique({
        where: { tokenHash: sha256(presented) },
        select: { familyId: true },
      });
      if (stored) {
        await prisma.refreshToken.updateMany({
          where: { familyId: stored.familyId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
    } catch (err) {
      // Logging out must succeed even if the database is unreachable — clearing
      // the cookies below is what actually ends the session for this browser.
      console.error('[auth/logout]', err?.message);
    }
  }

  const response = ok({ success: true });
  response.cookies.set(AUTH_COOKIE, '', clearedCookieOptions('/'));
  response.cookies.set(REFRESH_COOKIE, '', clearedCookieOptions('/api/auth'));
  return response;
}
