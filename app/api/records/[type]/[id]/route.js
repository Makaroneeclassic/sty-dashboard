/**
 * GET    /api/records/:type/:id — ดูว่าถ้าลบรายการนี้จะกระทบอะไรบ้าง
 * DELETE /api/records/:type/:id — ลบแบบกู้คืนได้ (ประทับ deletedAt)
 * POST   /api/records/:type/:id — กู้คืนรายการที่ลบไปแล้ว ({ action: 'restore' })
 *
 * ปลายทางเดียวสำหรับทุกฟีเจอร์ แทนการเขียนปุ่มลบซ้ำในทุกหน้า — กติกาว่าใครลบได้
 * ลบอะไรได้ และลบแล้วกระทบอะไร จึงอยู่ที่เดียวและเปลี่ยนพร้อมกันทั้งระบบ
 *
 * เฉพาะเจ้าของระบบเท่านั้น การลบข้ามฟีเจอร์เป็นอำนาจที่กว้างเกินกว่าจะแจกเป็น
 * สิทธิ์รายฟีเจอร์ — คนที่ลบใบลาของคนอื่นได้ ไม่ควรได้สิทธิ์ลบออเดอร์ไปด้วยโดยปริยาย
 */

import { prisma } from '@/lib/db';
import { getSession, can } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { recordDeleteEnabled } from '@/lib/settings';
import { DELETABLE, parseRecordId, countReferences } from '@/lib/record-delete';
import { ok, badRequest, notFound, forbidden, readJson, routeError } from '@/lib/json';

/** ตรวจสิทธิ์ + หาแถว — ใช้ร่วมกันทั้งสามเมธอด */
async function resolve(request, params) {
  const session = await getSession();
  if (!session) return { error: forbidden('กรุณาเข้าสู่ระบบ') };

  /**
   * ค่าเริ่มต้นคือเจ้าของระบบเท่านั้น แต่บางชนิดประกาศสิทธิ์ของตัวเองไว้ได้
   *
   * งานที่เป็นของฝ่ายใดฝ่ายหนึ่งชัดเจน (เช่นรอบเงินเดือนเป็นของฝ่ายบุคคล) ไม่ควร
   * ต้องรอเจ้าของระบบมากดลบให้ — ในเมื่อเป็นการลบแบบกู้คืนได้และถูกบันทึกไว้อยู่แล้ว
   */
  const { type: typeKey } = await params;
  const needed = DELETABLE[typeKey]?.permission;
  const allowed = session.role === 'owner' || (needed ? can(session, needed) : false);
  if (!allowed) {
    return {
      error: forbidden(
        needed
          ? 'ไม่มีสิทธิ์ลบรายการชนิดนี้'
          : 'เฉพาะเจ้าของระบบเท่านั้นที่ลบรายการได้'
      ),
    };
  }
  /**
   * ตรวจสวิตช์ที่นี่ด้วย ไม่ใช่แค่ซ่อนปุ่มบนหน้าจอ
   *
   * ปุ่มที่ถูกซ่อนไม่ได้แปลว่าฟีเจอร์ถูกปิด — ยิงมาที่ปลายทางนี้ตรง ๆ ก็ยังลบได้อยู่ดี
   */
  if (!(await recordDeleteEnabled())) {
    return {
      error: forbidden('ปุ่มลบรายการถูกปิดอยู่ — เปิดได้ที่หน้า ตั้งค่าระบบ'),
    };
  }

  const { id: rawId } = await params;
  const type = typeKey;
  const spec = DELETABLE[type];
  if (!spec) return { error: notFound('ลบรายการชนิดนี้ไม่ได้') };

  const id = parseRecordId(type, rawId);
  if (id == null) return { error: badRequest('รหัสรายการไม่ถูกต้อง') };

  const row = await prisma[spec.model].findUnique({ where: { id } });
  if (!row) return { error: notFound(`ไม่พบ${spec.label}นี้`) };

  return { session, spec, id, row, type };
}

export async function GET(request, { params }) {
  try {
    const found = await resolve(request, params);
    if (found.error) return found.error;
    const { spec, id, row, type } = found;

    const blocked = spec.blockedIf?.(row) ?? null;
    const references = await countReferences(prisma, type, id);

    return ok({
      label: spec.label,
      title: safeTitle(spec, row),
      alreadyDeleted: Boolean(row.deletedAt),
      blocked,
      references,
    });
  } catch (err) {
    return routeError('[api/records GET]', err);
  }
}

export async function DELETE(request, { params }) {
  try {
    const found = await resolve(request, params);
    if (found.error) return found.error;
    const { session, spec, id, row, type } = found;

    if (row.deletedAt) return badRequest(`${spec.label}นี้ถูกลบไปแล้ว`);

    const blocked = spec.blockedIf?.(row) ?? null;
    if (blocked) return badRequest(blocked);

    // นับก่อนลบ แล้วเก็บลงประวัติ — ถ้าวันหลังต้องกู้คืนจะได้รู้ว่ามีอะไรผูกอยู่
    const references = await countReferences(prisma, type, id);

    await prisma[spec.model].update({ where: { id }, data: { deletedAt: new Date() } });

    await writeAudit({
      session,
      action: 'record.delete',
      entityType: type,
      entityId: id,
      before: { title: safeTitle(spec, row) },
      after: { references, restorable: true },
      companyId: row.companyId ?? session.companyId,
      request,
    });

    return ok({
      message: `ลบ${spec.label}แล้ว — กู้คืนได้จากบันทึกการใช้งาน`,
      references,
    });
  } catch (err) {
    return routeError('[api/records DELETE]', err);
  }
}

export async function POST(request, { params }) {
  try {
    const found = await resolve(request, params);
    if (found.error) return found.error;
    const { session, spec, id, row, type } = found;

    const body = await readJson(request);
    if (body?.action !== 'restore') return badRequest('ไม่รู้จักคำสั่งนี้');
    if (!row.deletedAt) return badRequest(`${spec.label}นี้ไม่ได้ถูกลบอยู่`);

    await prisma[spec.model].update({ where: { id }, data: { deletedAt: null } });

    await writeAudit({
      session,
      action: 'record.restore',
      entityType: type,
      entityId: id,
      after: { title: safeTitle(spec, row) },
      companyId: row.companyId ?? session.companyId,
      request,
    });

    return ok({ message: `กู้คืน${spec.label}แล้ว` });
  } catch (err) {
    return routeError('[api/records POST]', err);
  }
}

/** ชื่อรายการ — ตัวสร้างชื่อพังไม่ควรทำให้ลบไม่ได้ */
function safeTitle(spec, row) {
  try {
    return spec.title?.(row) || String(row.id);
  } catch {
    return String(row.id);
  }
}
