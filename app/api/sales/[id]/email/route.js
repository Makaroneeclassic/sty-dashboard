/**
 * GET  /api/sales/:id/email — สถานะการตั้งค่าอีเมล + อีเมลลูกค้าที่มีอยู่
 * POST /api/sales/:id/email — ส่งเอกสารให้ลูกค้าทางอีเมล
 *
 * ใบเสนอราคาจะถูกเปิดลิงก์เซ็นรับให้อัตโนมัติแล้วส่งลิงก์นั้นไป — ลูกค้ากดยืนยัน
 * ได้จากอีเมลเลย ส่วนเอกสารชนิดอื่นส่งลิงก์เปิดดูอย่างเดียว
 *
 * แนบไฟล์ e-Tax XML ไปด้วยได้ (attachEtax) สำหรับลูกค้าองค์กรที่ขอไฟล์ไปเข้าระบบ
 * ของเขาเอง — ไฟล์ที่แนบเป็นไฟล์ก่อนเซ็น เหมือนที่ดาวน์โหลดจากปุ่มในหน้าเอกสาร
 */

import { prisma } from '@/lib/db';
import { authorize, can, ownsCompany } from '@/lib/session';
import { generateOpaqueToken, sha256 } from '@/lib/auth';
import { SALES_DOC_TYPES } from '@/lib/tax';
import { documentEmail, isEmail, mailerStatus, sendMail } from '@/lib/mailer';
import { buildEtaxXml, canIssueEtax, etaxFileName } from '@/lib/etax';
import { formatBaht } from '@/lib/thai';
import { writeAudit } from '@/lib/audit';
import { executiveSignatureGate } from '@/lib/sales-approval';
import { ok, badRequest, notFound, forbidden, fail, readJson, routeError } from '@/lib/json';

const SHARE_TTL_DAYS = 60;

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'sales.view');
  if (response) return response;

  const { id } = await params;

  try {
    const doc = await prisma.salesDocument.findUnique({
      where: { id },
      select: { id: true, companyId: true, customerEmail: true, customerName: true, docType: true },
    });
    if (!doc) return notFound('ไม่พบเอกสารนี้');
    if (!ownsCompany(session, doc.companyId, 'sales.view')) return forbidden();

    return ok({ mailer: mailerStatus(), customerEmail: doc.customerEmail });
  } catch (err) {
    return routeError('[api/sales/:id/email GET]', err);
  }
}

export async function POST(request, { params }) {
  const { session, response } = await authorize(request, 'sales.share');
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);

  const status = mailerStatus();
  if (!status.ready) {
    return fail(
      'ยังไม่ได้ตั้งค่าการส่งอีเมลบนเซิร์ฟเวอร์ — ใส่ SMTP_HOST/SMTP_USER/SMTP_PASS หรือ RESEND_API_KEY แล้ว MAIL_FROM ในไฟล์ .env',
      503
    );
  }

  try {
    const doc = await prisma.salesDocument.findUnique({
      where: { id },
      include: { items: { orderBy: { sortOrder: 'asc' } }, company: true },
    });
    if (!doc || doc.deletedAt) return notFound('ไม่พบเอกสารนี้');
    if (!ownsCompany(session, doc.companyId, 'sales.view')) return forbidden();

    // ใบเสนอราคา/ใบแจ้งหนี้ต้องอนุมัติก่อนถึงมือลูกค้า (lib/sales-approval.js)
    const gate = executiveSignatureGate(doc, 'ส่งอีเมลให้ลูกค้า');
    if (!gate.ok) return badRequest(gate.reason);

    const to = (body?.to ?? doc.customerEmail ?? '').trim();
    if (!isEmail(to)) return badRequest('กรุณาระบุอีเมลลูกค้าให้ถูกต้อง');

    const base = (process.env.APP_URL || new URL(request.url).origin).replace(/\/$/, '');

    // ใบเสนอราคา: เปิดลิงก์เซ็นรับให้เลย ลูกค้าจะได้กดยืนยันจากอีเมลได้
    let link = `${base}/sales/${doc.id}`;
    if (doc.docType === 'quotation' && can(session, 'sales.share')) {
      const token = generateOpaqueToken(24);
      await prisma.salesDocument.update({
        where: { id },
        data: {
          shareTokenHash: sha256(token),
          shareEnabled: true,
          shareExpiresAt: new Date(Date.now() + SHARE_TTL_DAYS * 86_400_000),
          status: doc.status === 'draft' ? 'sent' : doc.status,
        },
      });
      link = `${base}/q/${token}`;
    }

    // ---- ไฟล์ e-Tax แนบไปด้วย (ถ้าขอมาและเอกสารออกได้) ----
    const attachments = [];
    let etaxNote = null;
    if (body?.attachEtax) {
      const check = canIssueEtax(doc, doc.company);
      if (check.ok) {
        attachments.push({
          filename: etaxFileName(doc, doc.company),
          content: buildEtaxXml(doc, doc.company),
          contentType: 'application/xml',
        });
      } else {
        etaxNote = check.reason;
      }
    }

    const typeLabel = SALES_DOC_TYPES[doc.docType]?.labelTh ?? 'เอกสาร';
    const { subject, html } = documentEmail({
      docTypeLabel: typeLabel,
      docNumber: doc.docNumber,
      companyName: doc.company?.name ?? '',
      customerName: doc.customerName,
      total: formatBaht(doc.grandTotal),
      link,
      message: body?.message,
      signerName: doc.company?.authorizedSigner,
    });

    const result = await sendMail({
      to,
      subject: body?.subject?.trim() || subject,
      html,
      replyTo: doc.company?.email || undefined,
      attachments,
    });

    if (!result.ok) {
      return fail(`ส่งอีเมลไม่สำเร็จ: ${result.error ?? result.reason}`, 502);
    }

    // จำอีเมลลูกค้าไว้ ครั้งหน้าจะได้ไม่ต้องพิมพ์ใหม่ และทำเครื่องหมายว่าส่งแล้ว
    const now = new Date();
    await prisma.salesDocument.update({
      where: { id },
      data: {
        customerEmail: to,
        sentAt: doc.sentAt ?? now,
        status: doc.status === 'draft' ? 'sent' : doc.status,
      },
    });

    await writeAudit({
      session,
      action: 'sales.email',
      entityType: 'sales_document',
      entityId: doc.id,
      after: { docNumber: doc.docNumber, to, attachedEtax: attachments.length > 0 },
      companyId: doc.companyId,
      request,
    });

    return ok({
      sent: true,
      to,
      link,
      attachedEtax: attachments.length > 0,
      // บอกตรง ๆ ถ้าขอแนบ e-Tax แล้วแนบไม่ได้ — เงียบไว้จะทำให้เข้าใจว่าแนบไปแล้ว
      etaxNote,
    });
  } catch (err) {
    return routeError('[api/sales/:id/email POST]', err);
  }
}
