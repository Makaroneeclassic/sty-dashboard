/**
 * "ใครเป็นคนเปิดงานนี้" — อ่านจากคอลัมน์ก่อน ไม่มีค่อยย้อนจาก Audit Log
 *
 * งานที่บันทึกก่อนมีคอลัมน์ createdById ไม่มีชื่อผู้เปิดเก็บไว้เลย แต่ Audit Log
 * บันทึกไว้ตั้งแต่แรกว่าใครกดสร้าง — จึงใช้เป็นแหล่งสำรองให้งานเก่ายังตอบได้
 * แทนที่จะขึ้นว่า "ไม่ทราบ" ทั้งที่ข้อมูลมีอยู่
 *
 * เขียนรวมไว้ที่เดียวเพราะทั้งรถตู้และหม้อโปรดต้องการเรื่องเดียวกัน และจะมีธุรกิจ
 * อื่นตามมาอีก
 */

import { prisma } from './db';


/**
 * หาแถว Audit ที่ "ใกล้เวลาสร้างงานที่สุด" จากค่าในคอลัมน์ after
 *
 * ค่าอย่างเลขที่ออเดอร์ซ้ำกันได้ เพราะออเดอร์ที่ถูกลบไปแล้วคืนเลขให้ใบใหม่ใช้ต่อ
 * — การหยิบแถวแรกสุดจึงได้ชื่อคนของออเดอร์คนละใบ (เจอจริง: ได้ชื่อบัญชีทดสอบ
 * จากออเดอร์เก่าที่ใช้เลขเดียวกัน) เทียบระยะเวลาแทนจึงได้ใบที่ถูก
 */
async function nearestByField({ action, match, near }) {
  const rows = await prisma.auditLog.findMany({
    where: { action, after: { path: [match.key], equals: match.value } },
    select: { userId: true, actorEmail: true, createdAt: true },
    take: 50,
  });
  if (rows.length === 0) return null;
  if (!near) return rows[0];

  const target = new Date(near).getTime();
  return rows.reduce((best, row) =>
    Math.abs(row.createdAt.getTime() - target) < Math.abs(best.createdAt.getTime() - target) ? row : best
  );
}

/**
 * @param {object} p
 * @param {string|null} p.userId       ค่าจากคอลัมน์ createdById (ถ้ามี)
 * @param {string} p.action            action ใน Audit Log เช่น 'van.trip.create'
 * @param {string} [p.entityId]        id ของงานที่ใช้ค้นใน Audit Log
 * @param {{key: string, value: string}} [p.match]
 *   ทางค้นสำรองเมื่อ Audit Log แถวเก่าไม่ได้บันทึก entityId ไว้ — ค้นจากค่าใน
 *   คอลัมน์ after แทน เช่นเลขที่ออเดอร์ (ฝั่งหม้อโปรดเคยลืมใส่ entityId)
 * @param {Date} [p.near]
 *   เวลาที่งานถูกสร้าง — ใช้เลือกแถวที่ใกล้ที่สุดเมื่อค่าที่ใช้ค้นซ้ำกันได้
 * @returns {Promise<{name: string, from: 'record'|'audit'}|null>}
 */
export async function resolveCreator({ userId, action, entityId, match, near }) {
  if (userId) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { fullName: true },
    });
    if (user?.fullName) return { name: user.fullName, from: 'record' };
  }

  if (!action) return null;

  /**
   * เอาแถวแรกสุดเสมอ — การกระทำอื่นที่เกิดทีหลังไม่ใช่ "คนเปิดงาน"
   */
  const log =
    (entityId != null
      ? await prisma.auditLog.findFirst({
          where: { action, entityId: String(entityId) },
          orderBy: { createdAt: 'asc' },
          select: { userId: true, actorEmail: true },
        })
      : null) ??
    (match ? await nearestByField({ action, match, near }) : null);
  if (!log) return null;

  const user = log.userId
    ? await prisma.user.findUnique({ where: { id: log.userId }, select: { fullName: true } })
    : null;

  // ไม่มีชื่อก็ยังดีกว่าไม่บอกอะไรเลย — อีเมลระบุตัวคนได้เหมือนกัน
  const name = user?.fullName || log.actorEmail;
  return name ? { name, from: 'audit' } : null;
}
