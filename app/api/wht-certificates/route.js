/**
 * POST /api/wht-certificates — ออก 50 ทวิ { source, id|ids, agentId, ...ฟอร์ม }
 *
 * ที่มา (บริษัท ผู้จ่าย ทิศทาง รายการที่ผูก) คิดใหม่ที่เซิร์ฟเวอร์จาก source เสมอ — ส่วนที่
 * ฟอร์มแก้ได้คือรายละเอียดบนใบ (ชื่อ ที่อยู่ เลขภาษี ยอด ประเภทเงินได้ แบบ ภ.ง.ด.)
 */
import { authorize } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { createWhtCertificate, validateWhtInput, whtPrefill } from '@/lib/wht';
import { created, badRequest, forbidden, readJson, routeError } from '@/lib/json';
import { canIssueFor } from './_auth';

export async function POST(request) {
  const { session, response } = await authorize(request);
  if (response) return response;
  const body = (await readJson(request)) ?? {};

  try {
    const prefill = await whtPrefill({
      source: body.source,
      id: body.source === 'manual' ? body.companyId || session.companyId : body.id,
      ids: Array.isArray(body.ids) ? body.ids : [],
      agentId: body.agentId,
    });
    if (prefill.error) return badRequest(prefill.error);
    if (!canIssueFor(session, prefill.direction, prefill.companyId)) return forbidden('ไม่มีสิทธิ์ออก 50 ทวิ ของบริษัทนี้');

    const data = validateWhtInput(body);
    if (typeof data === 'string') return badRequest(data);

    const cert = await createWhtCertificate({
      companyId: prefill.companyId,
      direction: prefill.direction,
      data,
      sourceType: prefill.sourceType,
      sourceIds: prefill.sourceIds,
      userId: session.sub,
    });
    await writeAudit({
      session,
      action: 'wht.issue',
      entityType: 'wht_certificate',
      entityId: cert.id,
      after: { bookNo: cert.bookNo, runNo: cert.runNo, payee: cert.payeeName, tax: Number(cert.totalTax), source: cert.sourceType },
      companyId: cert.companyId,
      request,
    });
    return created({ certificate: cert });
  } catch (err) {
    if (String(err?.message ?? '').includes('ออก 50 ทวิ ไปแล้ว')) return badRequest(err.message);
    return routeError('[api/wht-certificates POST]', err);
  }
}
