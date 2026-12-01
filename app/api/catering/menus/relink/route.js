/**
 * POST /api/catering/menus/relink — ผูกรายการในออเดอร์เก่าเข้ากับเมนูย้อนหลัง
 *
 * ออเดอร์ที่เปิดไว้ก่อนมีทะเบียนเมนูไม่มี menuId ติดอยู่เลย รายงานยอดขายรายเมนู
 * จึงเห็นเป็น "ยังไม่ผูกเมนู" ทั้งก้อนและวิเคราะห์อะไรไม่ได้ ปุ่มนี้ไล่จับคู่ให้
 * ด้วยเกณฑ์เดียวกับตอนเปิดออเดอร์ (matchMenuByName) — ประวัติที่ผูกแล้วจึงเหมือนกับ
 * ที่ระบบจะทำให้เองในอนาคต ไม่ใช่คนละมาตรฐาน
 *
 * ส่ง { dryRun: true } มาก่อนได้ เพื่อดูว่าจะผูกอะไรบ้างโดยยังไม่เขียนลงฐานข้อมูล —
 * การเขียนทับข้อมูลเก่าเป็นร้อยแถวโดยไม่ได้ดูก่อนคือสิ่งที่ไม่ควรบังคับให้ใครทำ
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { matchMenuByName } from '@/lib/catering-menu';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, readJson, routeError } from '@/lib/json';
import { cateringCompanyId } from '@/lib/catering-company';

export async function POST(request) {
  const { session, response } = await authorize(request, 'catering.manage');
  if (response) return response;

  const body = await readJson(request);
  const dryRun = body?.dryRun === true;
  try {
    const companyId = await cateringCompanyId(session);
    const menus = await prisma.ctrMenu.findMany({
      where: { companyId, deletedAt: null },
      select: { id: true, name: true, menuCode: true },
    });
    if (menus.length === 0) {
      return badRequest('ยังไม่มีเมนูในทะเบียน — เพิ่มเมนูก่อนแล้วค่อยผูกย้อนหลัง');
    }

    const items = await prisma.ctrOrderItem.findMany({
      where: {
        menuId: null,
        order: { companyId, deletedAt: null, cancelledAt: null },
      },
      select: { id: true, itemName: true, lineTotal: true },
      take: 20_000,
    });

    const matches = [];
    for (const item of items) {
      const menu = matchMenuByName(menus, item.itemName);
      if (menu) matches.push({ itemId: item.id, menuId: menu.id, menuName: menu.name, itemName: item.itemName, value: Number(item.lineTotal) });
    }

    // สรุปให้ดูเป็นราย "เมนู" ไม่ใช่รายแถว — 200 แถวที่ผูกเข้าเมนูเดียวกันอ่านเป็นบรรทัดเดียวพอ
    const byMenu = new Map();
    for (const m of matches) {
      const row = byMenu.get(m.menuId) ?? { menuId: m.menuId, menuName: m.menuName, lines: 0, value: 0, samples: [] };
      row.lines += 1;
      row.value += m.value;
      if (row.samples.length < 3 && !row.samples.includes(m.itemName)) row.samples.push(m.itemName);
      byMenu.set(m.menuId, row);
    }
    const preview = [...byMenu.values()]
      .map((r) => ({ ...r, value: Math.round(r.value * 100) / 100 }))
      .sort((a, b) => b.lines - a.lines);

    if (dryRun) {
      return ok({ dryRun: true, scanned: items.length, matched: matches.length, preview });
    }

    // อัปเดตทีละเมนู (updateMany ต่อกลุ่ม) แทนทีละแถว — 93 แถวกลายเป็นไม่กี่ query
    let updated = 0;
    await prisma.$transaction(async (tx) => {
      for (const [menuId, row] of byMenu) {
        const ids = matches.filter((m) => m.menuId === menuId).map((m) => m.itemId);
        const res = await tx.ctrOrderItem.updateMany({
          where: { id: { in: ids }, menuId: null },
          data: { menuId },
        });
        updated += res.count;
        row.lines = res.count;
      }
    });

    await writeAudit({
      session,
      action: 'catering.menu.relink',
      entityType: 'ctr_order_item',
      after: { scanned: items.length, updated, menus: preview.length },
      request,
    });

    return ok({
      scanned: items.length,
      matched: matches.length,
      updated,
      preview,
      message:
        updated > 0
          ? `ผูกรายการย้อนหลังกับเมนูแล้ว ${updated} รายการ`
          : 'ไม่มีรายการเก่าที่ชื่อตรงกับเมนูในทะเบียน — ลองตั้งชื่อเมนูให้ตรงกับที่พิมพ์ในใบเสนอราคา',
    });
  } catch (err) {
    return routeError('[api/catering/menus/relink POST]', err);
  }
}
