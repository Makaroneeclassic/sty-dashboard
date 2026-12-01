/**
 * สิทธิ์ของ 50 ทวิ — ร่างให้ลูกค้า (customer_draft) ใช้สิทธิ์ออกเอกสารขายได้ด้วย
 * เพราะคนออกใบแจ้งหนี้คือคนที่ลูกค้าขอให้เตรียมร่าง · ใบที่บริษัทเป็นผู้หักต้องมี wht.issue
 */
import { can, ownsCompany } from '@/lib/session';

export function whtPermission(session, direction) {
  if (can(session, 'wht.issue')) return 'wht.issue';
  if (direction === 'customer_draft' && can(session, 'sales.issue')) return 'sales.issue';
  return null;
}

export function canIssueFor(session, direction, companyId) {
  const perm = whtPermission(session, direction);
  return Boolean(perm && ownsCompany(session, companyId, perm));
}
