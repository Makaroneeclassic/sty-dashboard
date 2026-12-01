/**
 * Audit log (§9).
 *
 * Every state-changing action records who did it, to what, and the before/after
 * shape. `actorEmail` is duplicated onto the row so the trail survives the user
 * being deleted. Writing the log must never break the action it describes, so
 * failures are swallowed and logged to the console.
 */

import { prisma } from './db';

export async function writeAudit({
  session,
  action,
  entityType,
  entityId,
  before,
  after,
  companyId,
  request,
}) {
  try {
    /**
     * โมดูลที่ยกมาจากระบบเดิม (รถตู้ · หม้อโปรด) ใช้ id เป็นตัวเลข ไม่ใช่ uuid
     * คอลัมน์ entityId จึงเป็นข้อความ ไม่ใช่ uuid — เก็บได้ทั้งสองแบบตรง ๆ
     * (เดิมเป็น uuid แล้ว PostgreSQL ปฏิเสธทั้งแถว ซึ่งถูกกลืนหายไปกับ catch ด้านล่าง)
     */
    const id = entityId == null ? null : String(entityId).slice(0, 64);

    await prisma.auditLog.create({
      data: {
        companyId: companyId ?? session?.companyId ?? null,
        userId: session?.sub ?? null,
        actorEmail: session?.email ?? null,
        action,
        entityType: entityType ?? null,
        entityId: id,
        before: before ? sanitise(before) : undefined,
        after: after ? sanitise(after) : undefined,
        ip: request ? clientIp(request) : null,
        userAgent: request?.headers?.get('user-agent')?.slice(0, 255) ?? null,
      },
    });
  } catch (err) {
    console.error('[audit] failed to write', action, err?.message);
  }
}

const REDACTED = ['passwordHash', 'password', 'tokenHash', 'twoFactorSecret', 'nationalId', 'bankAccount', 'channelToken', 'credentials'];

/** Drop secrets and un-serialisable types before the row hits a JSON column. */
function sanitise(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj ?? {})) {
    if (REDACTED.includes(k)) {
      out[k] = '[redacted]';
    } else if (typeof v === 'bigint') {
      out[k] = Number(v);
    } else if (v instanceof Date) {
      out[k] = v.toISOString();
    } else if (v && typeof v === 'object' && typeof v.toNumber === 'function') {
      out[k] = v.toNumber();
    } else if (v && typeof v === 'object') {
      out[k] = JSON.parse(JSON.stringify(v, (_, val) => (typeof val === 'bigint' ? Number(val) : val)));
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function clientIp(request) {
  const h = request?.headers;
  if (!h) return null;
  return (
    h.get('cf-connecting-ip') ||
    h.get('x-real-ip') ||
    h.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    null
  );
}
