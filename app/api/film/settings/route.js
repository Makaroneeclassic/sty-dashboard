/**
 * PATCH /api/film/settings { companyId, values } — ตัวแปรต้นทุนและการตั้งราคา
 *
 * มีผลกับการคำนวณหลังจากนี้เท่านั้น — ใบประเมินที่บันทึกไว้เก็บผลคำนวณทั้งก้อนไว้แล้ว
 */

import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { filmCompanyFor } from '@/lib/film';
import { FILM_SETTING_FIELDS, filmSettingsOf } from '@/lib/film-pricing';
import { ok, badRequest, forbidden, readJson, routeError } from '@/lib/json';

export async function PATCH(request) {
  const { session, response } = await authorize(request, 'film.manage');
  if (response) return response;
  const body = await readJson(request);

  try {
    const companyId = await filmCompanyFor(session, body?.companyId, 'film.manage', ownsCompany);
    if (!companyId) return forbidden('บริษัทนี้ยังไม่ได้เปิดใช้ธุรกิจฟิล์ม หรือไม่มีสิทธิ์');

    const values = {};
    for (const [key, label] of FILM_SETTING_FIELDS) {
      const raw = body?.values?.[key];
      if (raw === undefined) continue;
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0) return badRequest(`${label} ต้องเป็นตัวเลขไม่ติดลบ`);
      values[key] = n;
    }
    const merged = filmSettingsOf(values);
    if (merged.minMarginPercent > merged.targetMarginPercent) return badRequest('Margin ขั้นต่ำต้องไม่สูงกว่า Margin เป้าหมาย');
    if (merged.targetMarginPercent >= 95) return badRequest('Margin เป้าหมายสูงเกินไป');

    const before = await prisma.filmSettings.findUnique({ where: { companyId } });
    const row = await prisma.filmSettings.upsert({
      where: { companyId },
      update: { values: merged },
      create: { companyId, values: merged },
    });
    await writeAudit({
      session,
      action: 'film.settings.update',
      entityType: 'company',
      entityId: companyId,
      before: before?.values ?? null,
      after: merged,
      companyId,
      request,
    });
    return ok({ settings: filmSettingsOf(row.values) });
  } catch (err) {
    return routeError('[api/film/settings PATCH]', err);
  }
}
