/**
 * ลิงก์แชร์สาธารณะของรายงานคอนเทนต์ (/ct/<token>) — เปิดดูได้โดยไม่ต้องล็อกอิน (อ่านอย่างเดียว)
 *
 * ค้นด้วย sha256 ของ token เหมือนลิงก์เอกสารอื่นในระบบ และเก็บ token เข้ารหัสไว้อีกช่อง
 * เพื่อให้กดคัดลอกลิงก์เดิมซ้ำได้ (ไม่ต้องสร้างใหม่ทุกครั้งจนลิงก์ที่ส่งไปแล้วใช้ไม่ได้)
 */
import { randomBytes } from 'node:crypto';
import { prisma } from './db.js';
import { sha256 } from './auth.js';
import { encrypt, decrypt } from './crypto.js';

const appUrl = () => (process.env.APP_URL || 'http://localhost:3010').replace(/\/$/, '');
export const shareUrl = (token) => `${appUrl()}/ct/${token}`;

/** ลิงก์ปัจจุบันของรายงาน (ถ้าเปิดแชร์อยู่) */
export function currentShareUrl(report) {
  if (!report?.shareEnabled || !report.shareToken) return null;
  const t = decrypt(report.shareToken);
  return t ? shareUrl(t) : null;
}

/** เปิดแชร์ — ใช้ token เดิมถ้ามี · rotate = ออกลิงก์ใหม่ (ลิงก์เก่าใช้ไม่ได้ทันที) */
export async function enableShare(report, { rotate = false } = {}) {
  let token = !rotate && report.shareToken ? decrypt(report.shareToken) : null;
  if (!token) token = randomBytes(18).toString('base64url');
  await prisma.contentReport.update({
    where: { id: report.id },
    data: { shareEnabled: true, shareTokenHash: sha256(token), shareToken: encrypt(token) },
  });
  return shareUrl(token);
}

export async function disableShare(report) {
  await prisma.contentReport.update({ where: { id: report.id }, data: { shareEnabled: false } });
}

export async function reportByShareToken(token) {
  if (!token || String(token).length < 16) return null;
  const r = await prisma.contentReport.findUnique({
    where: { shareTokenHash: sha256(String(token)) },
    include: { profile: { select: { businessName: true, isActive: true, customContentTypes: true } } },
  });
  if (!r || !r.shareEnabled || r.status !== 'done' || !r.profile?.isActive) return null;
  return r;
}
