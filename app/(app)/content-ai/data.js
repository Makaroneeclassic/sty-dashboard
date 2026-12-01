import { notFound } from 'next/navigation';
import { prisma } from '@/lib/db';
import { ownsCompany } from '@/lib/session';
import { BUSINESS_LINES } from '@/lib/business-line';

/** หัวข้อที่ผู้ใช้คนนี้เข้าถึงได้ — ไม่ใช่ของตัวเอง/ถูกลบ = 404 */
export async function loadProfile(session, id) {
  const p = /^[0-9a-f-]{36}$/i.test(id ?? '') ? await prisma.contentProfile.findUnique({ where: { id } }) : null;
  if (!p || !p.isActive || !ownsCompany(session, p.companyId, 'content.ai')) notFound();
  return p;
}

/** สายธุรกิจในระบบ — ตัวเลือกในช่องสายธุรกิจ (พิมพ์สายอื่นเองได้) */
export const businessLineOptions = () => Object.values(BUSINESS_LINES).map((l) => ({ key: l.key, label: l.label }));

export const fmtDateTime = (d) => new Date(d).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'short' });
