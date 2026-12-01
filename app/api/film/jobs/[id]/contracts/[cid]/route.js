/**
 * PATCH /api/film/jobs/:id/contracts/:cid — { action }
 *   link  ขอลิงก์ให้เซ็นใหม่ (ลิงก์เดิมใช้ไม่ได้ทันที)
 *   sign  เซ็นบนเครื่องนี้ (หน้างาน) { signerName, signature, signerNote } — พนักงานที่เปิดให้เซ็นเป็นพยาน
 *   void  ยกเลิกฉบับนี้ (ต้องระบุเหตุผล) — ใช้เมื่อต้องออกฉบับใหม่
 */

import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { writeAudit, clientIp } from '@/lib/audit';
import { contractUrl, refreshContractLink, signContract, validateSignature } from '@/lib/contracts';
import { ok, badRequest, forbidden, notFound, readJson, routeError } from '@/lib/json';

/** GET — สัญญาฉบับเต็มสำหรับแสดงในหน้าต่างของใบงาน (ไม่ส่ง hash ของลิงก์ออกไป) */
export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'film.jobs');
  if (response) return response;
  const { id, cid } = await params;
  try {
    const contract = await prisma.jobContract.findFirst({ where: { id: cid, jobType: 'film_job', jobId: id } });
    if (!contract) return notFound('ไม่พบสัญญานี้');
    if (!ownsCompany(session, contract.companyId, 'film.jobs')) return forbidden();
    const { tokenHash, ...rest } = contract;
    return ok({ contract: { ...rest, hasLink: Boolean(tokenHash) && (!contract.tokenExpiresAt || contract.tokenExpiresAt > new Date()) } });
  } catch (err) {
    return routeError('[api/film/jobs/:id/contracts/:cid GET]', err);
  }
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'film.jobs');
  if (response) return response;
  const { id, cid } = await params;
  const body = (await readJson(request)) ?? {};

  try {
    const contract = await prisma.jobContract.findFirst({ where: { id: cid, jobType: 'film_job', jobId: id } });
    if (!contract) return notFound('ไม่พบสัญญานี้');
    if (!ownsCompany(session, contract.companyId, 'film.jobs')) return forbidden();

    if (body.action === 'link') {
      if (contract.status !== 'pending') return badRequest('ขอลิงก์ได้เฉพาะฉบับที่รอเซ็น');
      const { token } = await refreshContractLink(contract.id);
      await writeAudit({ session, action: 'contract.link', entityType: 'job_contract', entityId: contract.id, companyId: contract.companyId, request });
      return ok({ url: contractUrl(request, token) });
    }

    if (body.action === 'sign') {
      if (contract.status !== 'pending') return badRequest('สัญญาฉบับนี้เซ็นไปแล้วหรือถูกยกเลิก');
      const sig = validateSignature(body);
      if (typeof sig === 'string') return badRequest(sig);
      const res = await signContract(contract, {
        ...sig,
        via: 'onsite',
        ip: clientIp(request),
        userAgent: request.headers.get('user-agent'),
        witnessedById: session.sub,
      });
      if (res.error) return badRequest(res.error);
      await writeAudit({
        session,
        action: 'contract.sign',
        entityType: 'job_contract',
        entityId: contract.id,
        after: { signerName: sig.name, via: 'onsite', completedJob: res.completedJob },
        companyId: contract.companyId,
        request,
      });
      return ok({ signed: true, completedJob: res.completedJob });
    }

    if (body.action === 'void') {
      const reason = String(body.reason ?? '').trim();
      if (!reason) return badRequest('กรุณาระบุเหตุผลที่ยกเลิก');
      if (contract.status === 'void') return badRequest('ฉบับนี้ถูกยกเลิกไปแล้ว');
      await prisma.jobContract.update({ where: { id: contract.id }, data: { status: 'void', tokenHash: null } });
      await writeAudit({
        session,
        action: 'contract.void',
        entityType: 'job_contract',
        entityId: contract.id,
        before: { status: contract.status, signerName: contract.signerName },
        after: { reason },
        companyId: contract.companyId,
        request,
      });
      return ok({ voided: true });
    }

    return badRequest('การกระทำไม่ถูกต้อง');
  } catch (err) {
    return routeError('[api/film/jobs/:id/contracts/:cid PATCH]', err);
  }
}
