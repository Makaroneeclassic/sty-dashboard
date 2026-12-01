/**
 * GET   /api/settings          — ค่าตั้งค่าระดับระบบ (ค่าลับถูกปิดบัง)
 * PATCH /api/settings          — บันทึกค่า
 *
 * ค่าที่แก้ที่นี่มีผลทันทีโดยไม่ต้องรีสตาร์ทเซิร์ฟเวอร์ (lib/settings.js ล้างแคชให้)
 * ค่าลับถูกเข้ารหัส AES-256-GCM ก่อนบันทึก และไม่เคยถูกส่งกลับเป็นค่าเต็ม
 *
 * เฉพาะเจ้าของระบบและบริหารเท่านั้น — ค่าเหล่านี้เป็นกุญแจเข้าถึงบริการภายนอก
 */

import { authorize } from '@/lib/session';
import { readPublic, writeSettings } from '@/lib/settings';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, forbidden, readJson, serverError } from '@/lib/json';

function canManage(session) {
  return session.role === 'owner' || session.role === 'management';
}

export async function GET(request) {
  const { session, response } = await authorize(request, 'settings.manage');
  if (response) return response;
  if (!canManage(session)) return forbidden('ตั้งค่าระดับระบบได้เฉพาะบริหารขึ้นไป');

  const { searchParams } = new URL(request.url);
  const category = searchParams.get('category') || undefined;

  try {
    return ok({ settings: await readPublic(category) });
  } catch (err) {
    console.error('[api/settings GET]', err);
    return serverError();
  }
}

export async function PATCH(request) {
  const { session, response } = await authorize(request, 'settings.manage');
  if (response) return response;
  if (!canManage(session)) return forbidden('ตั้งค่าระดับระบบได้เฉพาะบริหารขึ้นไป');

  const body = await readJson(request);
  if (!body || typeof body !== 'object') return badRequest('ไม่มีข้อมูลที่จะบันทึก');

  try {
    const results = await writeSettings(body, session.sub);

    await writeAudit({
      session,
      action: 'settings.update',
      entityType: 'system_setting',
      // บันทึกเฉพาะว่าคีย์ไหนถูกแตะ ไม่บันทึกค่า — ค่าเหล่านี้เป็นความลับ
      after: { keys: results.map((r) => `${r.key}:${r.action}`) },
      request,
    });

    return ok({ results, settings: await readPublic() });
  } catch (err) {
    console.error('[api/settings PATCH]', err);
    return serverError();
  }
}
