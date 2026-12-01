/**
 * POST /api/public/contracts/:token — ช่าง/ลูกค้าเซ็นสัญญาจากลิงก์ (ไม่ต้องล็อกอิน)
 *
 * ความปลอดภัยอยู่ที่ token ในลิงก์ (ฐานข้อมูลเก็บแค่ sha256) และลิงก์มีอายุ
 * เซ็นได้ครั้งเดียว — ฉบับที่เซ็นแล้วเปิดดูได้ แต่เซ็นทับไม่ได้
 */

import { writeAudit, clientIp } from '@/lib/audit';
import { contractByToken, signContract, validateSignature } from '@/lib/contracts';
import { ok, badRequest, conflict, notFound, readJson, serverError } from '@/lib/json';

export async function POST(request, { params }) {
  const { token } = await params;
  const body = await readJson(request);

  try {
    const contract = await contractByToken(token);
    if (!contract) return notFound('ลิงก์นี้ไม่ถูกต้อง หมดอายุ หรือถูกยกเลิกไปแล้ว');
    if (contract.status === 'signed') return conflict('สัญญาฉบับนี้เซ็นไปแล้ว');

    const sig = validateSignature(body);
    if (typeof sig === 'string') return badRequest(sig);

    const res = await signContract(contract, {
      ...sig,
      via: 'link',
      ip: clientIp(request),
      userAgent: request.headers.get('user-agent'),
    });
    if (res.error) return conflict(res.error);

    await writeAudit({
      session: null,
      action: 'contract.sign',
      entityType: 'job_contract',
      entityId: contract.id,
      after: { signerName: sig.name, via: 'link', completedJob: res.completedJob },
      companyId: contract.companyId,
      request,
    });
    return ok({ signed: true });
  } catch (err) {
    console.error('[api/public/contracts POST]', err);
    return serverError();
  }
}
