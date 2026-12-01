/**
 * POST /api/public/sales-invite/:token — ผู้สมัครลงทะเบียนเป็นเซลฟรีแลนซ์ + เซ็นสัญญา (ไม่ต้องล็อกอิน)
 *
 * เซลที่ได้ยังไม่เปิดใช้งาน จนกว่ากรรมการจะลงนามฝั่งบริษัท (หน้าค่าคอม → แถบเซลภายนอก)
 */

import { writeAudit, clientIp } from '@/lib/audit';
import { MAX_SIGNATURE_CHARS } from '@/lib/contracts';
import { inviteByToken, registerFreelance, validateApplicant } from '@/lib/sales-invite';
import { ok, badRequest, notFound, serverError, readJson } from '@/lib/json';

export async function POST(request, { params }) {
  const { token } = await params;
  const body = await readJson(request);

  try {
    const invite = await inviteByToken(token);
    if (!invite) return notFound('ลิงก์นี้ไม่ถูกต้อง หมดอายุ หรือถูกใช้ครบแล้ว');

    const applicant = validateApplicant(body);
    if (typeof applicant === 'string') return badRequest(applicant);
    if (!body?.agree) return badRequest('กรุณาติ๊กยอมรับเงื่อนไขในสัญญา');
    const signature = String(body?.signature ?? '');
    if (!signature.startsWith('data:image/')) return badRequest('กรุณาเซ็นชื่อในกรอบ');
    if (signature.length > MAX_SIGNATURE_CHARS) return badRequest('ไฟล์ลายเซ็นใหญ่เกินไป');

    const res = await registerFreelance(invite, applicant, {
      signature,
      signerNote: String(body?.signerNote ?? '').trim().slice(0, 2000),
      ip: clientIp(request),
      userAgent: request.headers.get('user-agent'),
    });
    if (res.error) return badRequest(res.error);

    await writeAudit({
      session: null,
      action: 'commission.agent.register',
      entityType: 'sales_agent',
      entityId: res.agent.id,
      after: { name: applicant.name, inviteId: invite.id },
      companyId: invite.companyId,
      request,
    });
    return ok({ registered: true, activated: Boolean(res.activated) });
  } catch (err) {
    console.error('[api/public/sales-invite POST]', err);
    return serverError();
  }
}
