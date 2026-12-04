/**
 * POST /api/settings/router/test — { baseUrl?, apiKey? }
 *
 * เรียก GET {baseUrl}/v1/models แล้วคืนรายชื่อโมเดลให้การ์ด 9router เลือก
 * ทดสอบค่าที่เพิ่งพิมพ์ได้โดยไม่ต้องบันทึกก่อน — ช่องที่เว้นว่าง (หรือ token ที่ยังเป็น
 * ค่าปิดบัง ••••) ใช้ค่าที่บันทึกไว้แทน
 */

import { authorize } from '@/lib/session';
import { getSettings } from '@/lib/settings';
import { fetchRemoteModels } from '@/lib/ai/router';
import { ok, badRequest, forbidden, readJson } from '@/lib/json';

export async function POST(request) {
  const { session, response } = await authorize(request, 'settings.manage');
  if (response) return response;
  if (session.role !== 'owner' && session.role !== 'management') {
    return forbidden('ตั้งค่า 9router ได้เฉพาะบริหารขึ้นไป');
  }

  const body = (await readJson(request)) ?? {};
  const saved = await getSettings(['ai.router.baseUrl', 'ai.router.apiKey']);

  const typedKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
  const baseUrl = String(body.baseUrl ?? '').trim() || saved['ai.router.baseUrl'];
  const apiKey = typedKey && !typedKey.startsWith('•') ? typedKey : saved['ai.router.apiKey'];

  if (!baseUrl) return badRequest('กรอกที่อยู่ 9router ก่อน');

  const result = await fetchRemoteModels({ baseUrl, apiKey });
  return ok({ result });
}
