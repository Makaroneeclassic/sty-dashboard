/**
 * PATCH /api/contracts/:id { action: 'countersign', name, title, signature } — กรรมการลงนามฝั่งบริษัท
 *       { action: 'countersign', useCompanySignature: true }       — ใช้ลายเซ็นผู้มีอำนาจในข้อมูลบริษัท
 *
 * ใช้ได้กับสัญญาทุกชนิดที่อีกฝ่ายเซ็นแล้ว · ผู้ลงนาม = คนที่ถือสิทธิ์แก้แบบสัญญา (contract.manage)
 * หรือจัดการค่าคอม (commission.manage) สำหรับสัญญาเซลฟรีแลนซ์
 */

import { prisma } from '@/lib/db';
import { authorize, can, ownsCompany } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { companySignature, countersignContract, MAX_SIGNATURE_CHARS } from '@/lib/contracts';
import { ok, badRequest, forbidden, notFound, readJson, routeError } from '@/lib/json';

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request);
  if (response) return response;
  const { id } = await params;
  const body = (await readJson(request)) ?? {};
  if (body.action !== 'countersign') return badRequest('การกระทำไม่ถูกต้อง');

  try {
    const contract = await prisma.jobContract.findUnique({ where: { id } });
    if (!contract) return notFound('ไม่พบสัญญานี้');
    const perm = contract.kind === 'sales_freelance' && can(session, 'commission.manage') ? 'commission.manage' : 'contract.manage';
    if (!can(session, perm) || !ownsCompany(session, contract.companyId, perm)) {
      return forbidden('ต้องเป็นกรรมการ/ผู้มีอำนาจลงนามของบริษัท');
    }

    let sig;
    if (body.useCompanySignature) {
      sig = await companySignature(contract.companyId);
      if (!sig) return badRequest('บริษัทนี้ยังไม่ได้ตั้งลายเซ็นผู้มีอำนาจลงนาม — ตั้งได้ที่หน้าข้อมูลบริษัท หรือเซ็นเองในกรอบ');
    } else {
      const name = String(body.name ?? '').trim().slice(0, 150);
      if (name.length < 2) return badRequest('กรุณากรอกชื่อกรรมการผู้ลงนาม');
      const signature = String(body.signature ?? '');
      if (!signature.startsWith('data:image/')) return badRequest('กรุณาเซ็นชื่อในกรอบ');
      if (signature.length > MAX_SIGNATURE_CHARS) return badRequest('ไฟล์ลายเซ็นใหญ่เกินไป');
      sig = { name, title: String(body.title ?? '').trim().slice(0, 100), signature };
    }
    const name = sig.name;

    const res = await countersignContract(contract, { ...sig, userId: session.sub });
    if (res.error) return badRequest(res.error);

    await writeAudit({
      session,
      action: 'contract.countersign',
      entityType: 'job_contract',
      entityId: id,
      after: { kind: contract.kind, name, activatedAgent: res.activated },
      companyId: contract.companyId,
      request,
    });
    return ok({ countersigned: true, activated: res.activated });
  } catch (err) {
    return routeError('[api/contracts/:id PATCH]', err);
  }
}
