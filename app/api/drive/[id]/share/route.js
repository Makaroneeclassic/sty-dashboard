/**
 * POST   /api/drive/:id/share — แชร์ให้ผู้ใช้ในระบบ หรือสร้างลิงก์สาธารณะ
 * DELETE /api/drive/:id/share?shareId=… | ?linkId=… — ยกเลิกการแชร์
 *
 * ลิงก์สาธารณะเก็บเฉพาะ sha256 ของ token เหมือนลิงก์เซ็นใบเสนอราคา
 * **ลิงก์ตัวจริงถูกส่งกลับครั้งเดียวตอนสร้างเท่านั้น** ทำหายต้องสร้างใหม่ —
 * ฐานข้อมูลหลุดแล้วลิงก์ที่แจกไปยังใช้ไม่ได้
 */

import { prisma } from '@/lib/db';
import { authorize, crossCompany } from '@/lib/session';
import { validateLink } from '@/lib/drive';
import { loadNode } from '@/lib/drive-query';
import { generateOpaqueToken, sha256, hashPassword } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, notFound, forbidden, conflict, readJson, routeError } from '@/lib/json';

const appUrl = () => (process.env.APP_URL || 'http://localhost:3010').replace(/\/$/, '');

export async function POST(request, { params }) {
  const { session, response } = await authorize(request, 'document.view');
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);
  if (!body) return badRequest('ไม่มีข้อมูลที่จะบันทึก');

  try {
    const found = await loadNode(id, session);
    if (!found) return notFound('ไม่พบรายการนี้');
    if (!found.access.share) {
      return forbidden('แชร์ได้เฉพาะเจ้าของไฟล์ — ถ้าต้องการให้คนอื่นเห็น ให้เจ้าของเป็นคนแชร์');
    }

    const key = found.type === 'file' ? { documentId: id } : { folderId: id };
    return body.kind === 'link'
      ? createLink({ session, found, key, body, request })
      : shareWithUser({ session, found, key, body, request });
  } catch (err) {
    return routeError('[api/drive/:id/share POST]', err);
  }
}

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request, 'document.view');
  if (response) return response;

  const { id } = await params;
  const { searchParams } = new URL(request.url);
  const shareId = searchParams.get('shareId');
  const linkId = searchParams.get('linkId');
  if (!shareId && !linkId) return badRequest('ไม่ได้ระบุรายการที่จะยกเลิก');

  try {
    const found = await loadNode(id, session);
    if (!found) return notFound('ไม่พบรายการนี้');
    if (!found.access.share) return forbidden('ยกเลิกการแชร์ได้เฉพาะเจ้าของไฟล์');

    if (shareId) {
      const removed = await prisma.documentShare.deleteMany({
        where: { id: shareId, ...(found.type === 'file' ? { documentId: id } : { folderId: id }) },
      });
      if (removed.count === 0) return notFound('ไม่พบการแชร์นี้');

      await maybeResetVisibility(found, id);
      await writeAudit({
        session,
        action: 'drive.share.revoke',
        entityType: found.type === 'file' ? 'document' : 'drive_folder',
        entityId: id,
        before: { shareId },
        request,
      });
      return ok({ message: 'ยกเลิกการแชร์แล้ว' });
    }

    // ลิงก์ใช้ยกเลิก ไม่ใช่ลบ — ประวัติว่าเคยมีลิงก์นี้และถูกเปิดกี่ครั้งต้องอยู่ต่อ
    const link = await prisma.documentLink.updateMany({
      where: { id: linkId, ...(found.type === 'file' ? { documentId: id } : { folderId: id }) },
      data: { revokedAt: new Date() },
    });
    if (link.count === 0) return notFound('ไม่พบลิงก์นี้');

    await writeAudit({
      session,
      action: 'drive.link.revoke',
      entityType: found.type === 'file' ? 'document' : 'drive_folder',
      entityId: id,
      before: { linkId },
      request,
    });
    return ok({ message: 'ยกเลิกลิงก์แล้ว — ลิงก์เดิมใช้ไม่ได้ทันที' });
  } catch (err) {
    return routeError('[api/drive/:id/share DELETE]', err);
  }
}

// ---------- แชร์ให้ผู้ใช้ในระบบ ------------------------------------------------

async function shareWithUser({ session, found, key, body, request }) {
  const targetId = body.userId;
  if (!targetId) return badRequest('กรุณาเลือกผู้ใช้ที่จะแชร์ให้');
  if (targetId === session.sub) return badRequest('แชร์ให้ตัวเองไม่ได้');

  const permission = body.permission === 'edit' ? 'edit' : 'view';

  const target = await prisma.user.findUnique({
    where: { id: targetId },
    select: { id: true, fullName: true, companyId: true, status: true, deletedAt: true },
  });
  if (!target || target.deletedAt) return notFound('ไม่พบผู้ใช้นี้');
  if (target.status === 'suspended') return badRequest('บัญชีนี้ถูกระงับอยู่ แชร์ให้ไม่ได้');
  /**
   * แชร์ข้ามบริษัทได้เฉพาะคนที่ดูเอกสารได้ทุกบริษัท
   *
   * เดิมห้ามทุกกรณี ซึ่งถูกสำหรับพนักงานทั่วไป (ไฟล์ของบริษัทหนึ่งไม่ควรไหลไปอีก
   * บริษัทเพราะใครก็กดแชร์ได้) แต่ผิดสำหรับเจ้าของระบบที่ดูแลทั้งเครือ — เขาเห็น
   * ไฟล์ทั้งสองบริษัทอยู่แล้ว การบังคับให้ไปใช้ลิงก์สาธารณะแทนกลับปลอดภัยน้อยกว่า
   * เพราะลิงก์ส่งต่อได้และไม่รู้ว่าใครเปิด ส่วนการแชร์ให้บัญชีจริงมีชื่อคนกำกับ
   */
  if (target.companyId !== session.companyId && !crossCompany(session, 'document.view')) {
    return badRequest('แชร์ข้ามบริษัทไม่ได้ — ถ้าต้องการให้คนนอกเห็น ใช้การแชร์ด้วยลิงก์แทน');
  }

  try {
    const share = await prisma.documentShare.create({
      data: {
        ...key,
        sharedWithId: targetId,
        permission,
        sharedById: session.sub,
        note: body.note?.trim() || null,
      },
      include: { sharedWith: { select: { id: true, fullName: true, email: true } } },
    });

    // ไฟล์ที่เคยส่วนตัวกลายเป็น "แชร์เฉพาะคน" อัตโนมัติ — ผู้ใช้ไม่ต้องมาตั้งสองที่
    await bumpVisibility(found, key);

    await writeAudit({
      session,
      action: 'drive.share.create',
      entityType: found.type === 'file' ? 'document' : 'drive_folder',
      entityId: found.node.id,
      after: {
        to: target.fullName,
        permission,
        // แชร์ไฟล์ของคนอื่น หรือแชร์ข้ามบริษัท — สองอย่างที่คนตรวจย้อนหลังต้องเห็น
        onBehalfOfOwner: found.access.reason === 'admin-all' ? true : undefined,
        crossCompany: target.companyId !== session.companyId ? true : undefined,
      },
      companyId: found.node.companyId,
      request,
    });

    return created({ share, message: `แชร์ให้ ${target.fullName} แล้ว` });
  } catch (err) {
    if (err?.code === 'P2002') return conflict('แชร์ให้คนนี้อยู่แล้ว — แก้สิทธิ์ได้ที่รายการด้านล่าง');
    throw err;
  }
}

// ---------- ลิงก์สาธารณะ -------------------------------------------------------

async function createLink({ session, found, key, body, request }) {
  const invalid = validateLink(body);
  if (invalid) return badRequest(invalid);

  const token = generateOpaqueToken();
  const link = await prisma.documentLink.create({
    data: {
      ...key,
      tokenHash: sha256(token),
      passwordHash: body.password ? await hashPassword(String(body.password)) : null,
      expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
      maxDownloads: body.maxDownloads ? Number(body.maxDownloads) : null,
      allowUpload: found.type === 'folder' && body.allowUpload === true,
      createdById: session.sub,
    },
  });

  await bumpVisibility(found, key);

  await writeAudit({
    session,
    action: 'drive.link.create',
    entityType: found.type === 'file' ? 'document' : 'drive_folder',
    entityId: found.node.id,
    after: {
      expiresAt: link.expiresAt,
      maxDownloads: link.maxDownloads,
      hasPassword: Boolean(link.passwordHash),
    },
    request,
  });

  return created({
    link: {
      id: link.id,
      expiresAt: link.expiresAt,
      maxDownloads: link.maxDownloads,
      hasPassword: Boolean(link.passwordHash),
    },
    // ครั้งเดียวเท่านั้น — ดูหมายเหตุที่หัวไฟล์
    url: `${appUrl()}/d/${token}`,
    message: 'สร้างลิงก์แล้ว — คัดลอกเก็บไว้ ระบบไม่แสดงลิงก์นี้อีก',
  });
}

// ---------- การมองเห็น ---------------------------------------------------------

/** ยกระดับจาก private เป็น shared เมื่อมีการแชร์ครั้งแรก */
async function bumpVisibility(found, key) {
  if (found.node.visibility !== 'private') return;
  if (key.documentId) {
    await prisma.document.update({
      where: { id: key.documentId },
      data: { visibility: 'shared', isPrivate: false },
    });
  } else {
    await prisma.driveFolder.update({ where: { id: key.folderId }, data: { visibility: 'shared' } });
  }
}

/** ถอนกลับเป็นส่วนตัวเมื่อไม่เหลือการแชร์และลิงก์ที่ใช้ได้เลย */
async function maybeResetVisibility(found, id) {
  if (found.node.visibility !== 'shared') return;
  const where = found.type === 'file' ? { documentId: id } : { folderId: id };

  const [shares, links] = await Promise.all([
    prisma.documentShare.count({ where }),
    prisma.documentLink.count({ where: { ...where, revokedAt: null } }),
  ]);
  if (shares + links > 0) return;

  if (found.type === 'file') {
    await prisma.document.update({ where: { id }, data: { visibility: 'private', isPrivate: true } });
  } else {
    await prisma.driveFolder.update({ where: { id }, data: { visibility: 'private' } });
  }
}
