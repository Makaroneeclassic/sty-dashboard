/**
 * PATCH /api/pos/settings — เปิด/ปิดการขายจริงที่หน้า POS { posLive: boolean }
 *
 * ช่วงที่ ProMaxx ยังเป็นระบบหลักต้องปิดไว้ (ดูแผนช่วงใช้คู่กัน) — เปิดวันตัดระบบ
 * ใช้สิทธิ์เดียวกับการแก้ข้อมูลบริษัท เพราะเป็นการตัดสินใจระดับบริษัท ไม่ใช่ของพนักงานขาย
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, readJson, routeError } from '@/lib/json';

export async function PATCH(request) {
  const { session, response } = await authorize(request, 'company.profile.edit');
  if (response) return response;
  const body = await readJson(request);
  if (typeof body?.posLive !== 'boolean') return badRequest('ระบุ posLive เป็น true หรือ false');
  try {
    const company = await prisma.company.update({
      where: { id: session.companyId },
      data: { posLive: body.posLive },
      select: { id: true, posLive: true },
    });
    await writeAudit({
      session,
      action: body.posLive ? 'pos.live.on' : 'pos.live.off',
      entityType: 'company',
      entityId: company.id,
      after: { posLive: company.posLive },
      companyId: company.id,
      request,
    });
    return ok({ posLive: company.posLive });
  } catch (err) {
    return routeError('[api/pos/settings PATCH]', err);
  }
}
