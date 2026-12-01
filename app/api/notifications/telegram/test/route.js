/**
 * POST /api/notifications/telegram/test — ส่งข้อความทดสอบเข้าห้องหนึ่ง
 *
 * ตอบคำถามเดียวกับปุ่มทดสอบของฝั่ง LINE: "ที่กรอก Chat ID กับบอทไปนั้น ใช้ได้จริงไหม"
 * ถ้าไม่มีปุ่มนี้ คนตั้งค่าจะรู้ว่าผิดก็ต่อเมื่อมีเหตุการณ์จริงแล้วไม่มีใครได้รับ
 *
 * ผลลัพธ์บันทึกลง notification_logs เหมือนการส่งจริง จึงเห็นในประวัติว่าเคยทดสอบเมื่อไร
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { pushToChat } from '@/lib/notify';
import { chatTestText } from '@/lib/telegram';
import { badRequest, notFound, ok, readJson, routeError } from '@/lib/json';

export async function POST(request) {
  const { session, response } = await authorize(request, 'notification.manage');
  if (response) return response;

  const body = await readJson(request);
  if (!body?.telegramChatId) return badRequest('กรุณาเลือกห้องที่จะทดสอบ');

  try {
    const chat = await prisma.telegramChat.findFirst({
      where: { id: body.telegramChatId, companyId: session.companyId },
      // อ่านชื่อบริษัทจากฐานข้อมูล ไม่ใช่จาก session
      include: { company: { select: { name: true } } },
    });
    if (!chat) return notFound('ไม่พบห้องนี้');

    /**
     * ชื่อบริษัทต้องมาจากฐานข้อมูล ไม่ใช่ session.companyName
     *
     * session.companyName ถูกฝังไว้ใน token ตอนล็อกอิน — เปลี่ยนชื่อบริษัทแล้ว
     * คนที่ยังไม่ออกจากระบบจะพก "ชื่อเก่า" ติดตัวไปจนกว่า token จะหมดอายุ
     * ข้อความที่ส่งออกไปหาคนนอกจึงขึ้นชื่อบริษัทที่เลิกใช้แล้ว
     *
     * และห้องนี้ผูกกับบริษัทของมันเองอยู่แล้ว — ชื่อที่ถูกต้องคือของบริษัทนั้น
     * ไม่ใช่ของคนที่บังเอิญกดปุ่มทดสอบ
     */
    const text = chatTestText(chat.name, chat.company?.name ?? session.companyName);
    const result = await pushToChat({ chatId: chat.chatId, botToken: chat.botToken, text });

    await prisma.notificationLog.create({
      data: {
        companyId: chat.companyId,
        eventType: 'test',
        channel: 'telegram',
        telegramChatId: chat.id,
        status: result.status,
        requestPayload: { text },
        response: result.response ?? undefined,
        errorMessage: result.error ?? null,
      },
    });

    if (!result.ok) {
      return ok({
        success: false,
        // ข้อความจาก Telegram บอกทางแก้อยู่แล้ว (ยังไม่ได้เชิญบอทเข้ากลุ่ม / chat id ผิด)
        error: result.error,
        hint:
          'ถ้าเป็นกลุ่ม ต้องเชิญบอทเข้ากลุ่มก่อน แล้วพิมพ์ /start ในกลุ่มหนึ่งครั้ง ' +
          'และ Chat ID ของกลุ่มจะขึ้นต้นด้วยเครื่องหมายลบเสมอ',
      });
    }

    return ok({ success: true, message: `ส่งข้อความทดสอบไปที่ "${chat.name}" แล้ว` });
  } catch (err) {
    return routeError('[api/notifications/telegram/test POST]', err);
  }
}
