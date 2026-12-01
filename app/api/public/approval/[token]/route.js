/**
 * ปลายทางสำหรับลิงก์ "ให้ผู้บริหารเซ็น" — **ไม่ต้องล็อกอิน**
 *
 * POST /api/public/approval/:token — บันทึกลายเซ็นผู้มีอำนาจลงนามลงบนใบเสนอราคา
 *
 * ทำไมถึงไม่ต้องล็อกอิน: จุดประสงค์ของฟีเจอร์นี้คือส่งลิงก์ไปให้ผู้บริหารเซ็นจาก
 * มือถือได้ทันที คนที่ต้องเซ็นมักไม่มีบัญชีในระบบ หรือมีแต่ไม่ได้เปิดค้างไว้
 * ความปลอดภัยจึงอยู่ที่ตัวลิงก์: token สุ่ม 24 ไบต์ ฐานข้อมูลเก็บแค่ sha256
 * มีวันหมดอายุ ปิดได้ทุกเมื่อ และเซ็นได้ครั้งเดียวต่อหนึ่งลิงก์
 *
 * ต่างจากลิงก์ของลูกค้า (/api/public/quotation) ตรงที่อันนี้ไปลงช่อง "ผู้มีอำนาจ
 * ลงนาม" ฝั่งบริษัท ไม่ใช่ช่อง "ผู้สั่งซื้อ" และไม่เปลี่ยนสถานะเอกสาร —
 * การอนุมัติภายในไม่ได้แปลว่าลูกค้าตอบรับแล้ว
 */

import { prisma } from '@/lib/db';
import { sha256 } from '@/lib/auth';
import { clientIp, writeAudit } from '@/lib/audit';
import { ok, badRequest, notFound, conflict, readJson, serverError } from '@/lib/json';

/** ~1.5 MB — ลายเซ็นจาก canvas ปกติไม่ถึง 100 KB */
const MAX_SIGNATURE_CHARS = 1_500_000;

export async function findApprovalDoc(token) {
  if (!token || token.length < 16) return null;
  const doc = await prisma.salesDocument.findUnique({
    where: { approvalTokenHash: sha256(token) },
    include: { items: { orderBy: { sortOrder: 'asc' } } },
  });
  if (!doc || doc.deletedAt || doc.status === 'cancelled') return null;

  // เซ็นแล้วยังเปิดดูได้ — คนเซ็นควรกลับมาดูสิ่งที่ตัวเองเซ็นไว้ได้
  // (ระบบปิด approvalEnabled หลังเซ็นเพื่อกันเซ็นซ้ำ ไม่ใช่เพื่อกันอ่าน)
  if (!doc.approvalEnabled && !doc.internalSignedAt) return null;
  if (doc.approvalExpiresAt && doc.approvalExpiresAt < new Date()) return null;
  return doc;
}

export async function POST(request, { params }) {
  const { token } = await params;

  try {
    const doc = await findApprovalDoc(token);
    if (!doc) return notFound('ลิงก์นี้ใช้ไม่ได้แล้ว');
    if (doc.internalSignedAt) return conflict('ใบนี้ถูกเซ็นไปแล้ว');

    const body = await readJson(request);
    const name = String(body?.signerName ?? '').trim();
    const position = String(body?.signerPosition ?? '').trim();
    const signature = String(body?.signature ?? '');
    const note = String(body?.note ?? '').trim();

    if (name.length < 2) return badRequest('กรุณากรอกชื่อ–นามสกุลผู้ลงนาม');
    if (name.length > 150) return badRequest('ชื่อยาวเกินไป');
    if (position.length > 100) return badRequest('ตำแหน่งยาวเกินไป');
    if (!signature.startsWith('data:image/png;base64,')) {
      return badRequest('กรุณาเซ็นชื่อในกรอบก่อนกดยืนยัน');
    }
    if (signature.length > MAX_SIGNATURE_CHARS) return badRequest('ไฟล์ลายเซ็นใหญ่เกินไป');

    const signedAt = new Date();
    await prisma.salesDocument.update({
      where: { id: doc.id },
      data: {
        internalSignedAt: signedAt,
        internalSignerName: name,
        internalSignerPosition: position || null,
        internalSignature: signature,
        internalSignerNote: note || null,
        internalSignerIp: clientIp(request),
        // ปิดลิงก์ทันทีหลังเซ็น — ลิงก์หนึ่งเส้นใช้เซ็นได้ครั้งเดียว
        // ถ้าต้องเซ็นใหม่ ให้คนในระบบกดสร้างลิงก์ใหม่ ซึ่งมีร่องรอยว่าใครสั่ง
        approvalEnabled: false,
      },
    });

    /**
     * บันทึกไว้ในประวัติการใช้งานแม้จะไม่มี session
     *
     * คนเซ็นไม่ได้ล็อกอิน จึงไม่มี userId — เก็บชื่อที่กรอกกับ IP ไว้แทน
     * ซึ่งเป็นหลักฐานเท่าที่ลิงก์แบบไม่ต้องล็อกอินจะให้ได้ และดีกว่าไม่บันทึกอะไรเลย
     */
    await writeAudit({
      session: null,
      action: 'sales.signature.signed',
      entityType: 'sales_document',
      entityId: doc.id,
      after: { docNumber: doc.docNumber, signerName: name, signerPosition: position || null },
      companyId: doc.companyId,
      request,
    });

    return ok({
      signedAt,
      signerName: name,
      message: 'บันทึกลายเซ็นเรียบร้อย ขอบคุณครับ',
    });
  } catch (err) {
    console.error('[api/public/approval POST]', err);
    return serverError();
  }
}
