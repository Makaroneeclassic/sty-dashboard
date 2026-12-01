/**
 * POST /api/settings/d1 — { action }
 *
 *   test        ทดสอบการเชื่อมต่อ Cloudflare D1 ด้วยค่าที่บันทึกไว้
 *   initSchema  สร้างตาราง ai_conversations / ai_messages บน D1 (idempotent)
 *   migrate     ย้ายประวัติที่เก็บอยู่ใน PostgreSQL ขึ้น D1
 *
 * ทั้งสามอย่างทำจากหน้าเว็บได้ จึงไม่ต้องติดตั้ง wrangler หรือเข้าเซิร์ฟเวอร์
 * เพื่อเปิดใช้งานประวัติแชทบน D1
 */

import { authorize } from '@/lib/session';
import { pingD1 } from '@/lib/d1';
import { ensureChatSchema, migrateChatsToD1, chatStats } from '@/lib/ai/store';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, forbidden, readJson, serverError } from '@/lib/json';

export async function POST(request) {
  const { session, response } = await authorize(request, 'settings.manage');
  if (response) return response;
  if (session.role !== 'owner' && session.role !== 'management') {
    return forbidden('จัดการที่เก็บประวัติแชทได้เฉพาะบริหารขึ้นไป');
  }

  const body = await readJson(request);
  const action = body?.action;

  try {
    switch (action) {
      case 'test': {
        const health = await pingD1();
        return ok({ health, stats: await chatStats() });
      }

      case 'initSchema': {
        const created = await ensureChatSchema({ force: true });
        if (!created) return badRequest('ยังไม่ได้กรอกค่าเชื่อมต่อ D1 ให้ครบ');

        await writeAudit({
          session,
          action: 'settings.d1_init_schema',
          entityType: 'system_setting',
          request,
        });
        return ok({ success: true, stats: await chatStats() });
      }

      case 'migrate': {
        const result = await migrateChatsToD1();

        await writeAudit({
          session,
          action: 'settings.d1_migrate',
          entityType: 'system_setting',
          after: result,
          request,
        });
        return ok({ result, stats: await chatStats() });
      }

      default:
        return badRequest('การกระทำไม่ถูกต้อง');
    }
  } catch (err) {
    console.error('[api/settings/d1]', err);
    return serverError(err.message);
  }
}
