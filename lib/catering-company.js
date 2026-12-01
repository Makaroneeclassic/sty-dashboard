/**
 * บริษัทที่ข้อมูลหม้อโปรดใหม่ควรถูกบันทึกในนาม
 *
 * ธุรกิจหม้อโปรดอยู่ใต้บริษัทเดียว (สายธุรกิจ slug 'catering') — เมนู หมวด วัตถุดิบ
 * สถานะออเดอร์ ล้วนตั้งไว้ที่บริษัทนั้น แต่พนักงานบริษัทอื่นในเครือที่ได้สิทธิ์
 * catering.manage ระดับทุกบริษัทก็ทำงานให้หม้อโปรดได้
 *
 * เดิมทุกปลายทางเขียนด้วย session.companyId ผลคือพนักงาน รวย3000 เพิ่มเมนูแล้ว
 * หมวดที่เลือก (ซึ่งเป็นของ ออร์บิท) ถูกปฏิเสธ หรือหมวด/ลูกค้าที่สร้างใหม่ไปตกอยู่ใต้
 * รวย3000 ที่ไม่มีเมนูหรือออเดอร์สักใบ — มองเห็นอยู่ในรายการแต่ใช้ด้วยกันไม่ได้
 *
 * ลำดับการเลือก:
 *   1. hint — บริษัทของสิ่งที่อ้างถึง (หมวดที่เลือก · วัตถุดิบ) ถ้ามีสิทธิ์ในบริษัทนั้น
 *   2. ไม่มีสิทธิ์ข้ามบริษัท → บริษัทตัวเองเหมือนเดิม
 *   3. บริษัทที่เลือกไว้บนแถบบนสุด
 *   4. บริษัทตัวเองถ้ามีสายธุรกิจหม้อโปรด ไม่งั้นบริษัทเจ้าของสายธุรกิจหม้อโปรด
 */

import { prisma } from './db.js';
import { crossCompany, ownsCompany } from './session.js';
import { viewingCompanyId } from './company-filter.js';

const PERMISSION = 'catering.manage';

export async function cateringCompanyId(session, { hint = null } = {}) {
  if (hint && ownsCompany(session, hint, PERMISSION)) return hint;
  if (!crossCompany(session, PERMISSION)) return session.companyId;

  const viewing = await viewingCompanyId(session, 'catering.view');
  if (viewing) return viewing;

  const lines = await prisma.businessLine.findMany({
    where: { slug: 'catering', isActive: true },
    select: { companyId: true },
  });
  if (lines.some((l) => l.companyId === session.companyId)) return session.companyId;
  return lines[0]?.companyId ?? session.companyId;
}
