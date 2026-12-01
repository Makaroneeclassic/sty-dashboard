/**
 * POST /api/notifications/test — ส่งข้อความทดสอบเข้ากลุ่มหนึ่ง
 *
 * มีไว้เพื่อตอบคำถามเดียว: "ที่กรอก Group ID กับ token ไปนั้น ใช้ได้จริงไหม" —
 * ถ้าไม่มีปุ่มนี้ คนตั้งค่าจะรู้ว่าผิดก็ต่อเมื่อมีเหตุการณ์จริงเกิดขึ้นแล้วไม่มีใครได้รับ
 *
 * ผลลัพธ์ถูกบันทึกลง notification_logs เหมือนการส่งจริง จึงเห็นได้ในประวัติว่าเคยทดสอบ
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { pushToGroup } from '@/lib/line';
import { badRequest, fail, notFound, ok, readJson, routeError } from '@/lib/json';

export async function POST(request) {
  const { session, response } = await authorize(request, 'notification.manage');
  if (response) return response;

  const body = await readJson(request);
  if (!body?.lineGroupId) return badRequest('กรุณาเลือกกลุ่มที่จะทดสอบ');

  try {
    const group = await prisma.lineGroup.findFirst({
      where: { id: body.lineGroupId, companyId: session.companyId },
    });
    if (!group) return notFound('ไม่พบกลุ่มนี้');

    const message = {
      type: 'text',
      text: `🔔 ทดสอบการแจ้งเตือนจากระบบหลังบ้าน\nกลุ่ม: ${group.name}\nโดย: ${session.name}\n\nถ้าเห็นข้อความนี้ แปลว่าตั้งค่าถูกต้องแล้ว`,
    };

    const result = await pushToGroup({
      lineGroupId: group.lineGroupId,
      channelToken: group.channelToken,
      message,
    });

    await prisma.notificationLog.create({
      data: {
        companyId: group.companyId,
        eventType: 'test',
        lineGroupId: group.id,
        status: result.status,
        requestPayload: message,
        response: result.response ?? undefined,
        errorMessage: result.error ?? null,
      },
    });

    if (!result.ok) {
      // ส่งไม่ผ่านไม่ใช่ระบบพัง — เป็นการตั้งค่าที่ยังไม่ถูก บอกให้ชัดว่าติดตรงไหน
      return fail(result.error ?? 'ส่งข้อความทดสอบไม่สำเร็จ', result.status === 'skipped' ? 400 : 502);
    }

    return ok({ message: `ส่งข้อความทดสอบเข้ากลุ่ม "${group.name}" แล้ว` });
  } catch (err) {
    return routeError('[api/notifications/test POST]', err);
  }
}
