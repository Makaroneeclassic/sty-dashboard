/**
 * GET    /api/drive/:id — รายละเอียดไฟล์/โฟลเดอร์ พร้อมรายการแชร์และลิงก์
 * PATCH  /api/drive/:id — เปลี่ยนชื่อ ย้าย ตั้งการมองเห็น ปักดาว
 * DELETE /api/drive/:id — ลบ (soft delete)
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { validateName, linkStatus } from '@/lib/drive';
import { loadNode } from '@/lib/drive-query';
import { resolveDownloadUrl } from '@/lib/storage';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, notFound, forbidden, readJson, routeError } from '@/lib/json';

const VISIBILITIES = ['private', 'shared', 'company'];

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'document.view');
  if (response) return response;

  const { id } = await params;
  try {
    const found = await loadNode(id, session);
    if (!found) return notFound('ไม่พบรายการนี้');
    if (!found.access.read) return forbidden();

    const where = found.type === 'file' ? { documentId: id } : { folderId: id };

    const [shares, links] = await Promise.all([
      prisma.documentShare.findMany({
        where,
        include: {
          sharedWith: { select: { id: true, fullName: true, email: true } },
          sharedBy: { select: { fullName: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.documentLink.findMany({
        where: { ...where, revokedAt: null },
        select: {
          id: true,
          expiresAt: true,
          maxDownloads: true,
          downloadCount: true,
          allowUpload: true,
          lastAccessAt: true,
          createdAt: true,
          passwordHash: true,
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    return ok({
      type: found.type,
      node: found.node,
      access: found.access,
      // URL ดาวน์โหลดถูก presign ฝั่งเซิร์ฟเวอร์ — key ดิบไม่เคยออกไปให้เบราว์เซอร์เดา
      downloadUrl: found.type === 'file' ? resolveDownloadUrl(found.node.storageKey) : null,
      shares,
      links: links.map(({ passwordHash, ...l }) => ({
        ...l,
        hasPassword: Boolean(passwordHash),
        status: linkStatus({ ...l, passwordHash }),
      })),
    });
  } catch (err) {
    return routeError('[api/drive/:id GET]', err);
  }
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'document.view');
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);
  if (!body) return badRequest('ไม่มีข้อมูลที่จะบันทึก');

  try {
    const found = await loadNode(id, session);
    if (!found) return notFound('ไม่พบรายการนี้');

    // ปักดาวเป็นเรื่องส่วนตัวของแต่ละคน แค่เปิดดูได้ก็ปักได้
    if (body.action === 'favourite') {
      if (!found.access.read) return forbidden();
      return toggleFavourite({ id, type: found.type, session, on: body.value !== false });
    }

    if (!found.access.write) return forbidden('ไม่มีสิทธิ์แก้ไขรายการนี้');

    const data = {};
    if (body.name !== undefined) {
      const invalid = validateName(body.name);
      if (invalid) return badRequest(invalid);
      if (found.type === 'file') data.title = body.name.trim();
      else data.name = body.name.trim();
    }

    if (body.visibility !== undefined) {
      if (!VISIBILITIES.includes(body.visibility)) return badRequest('ระดับการมองเห็นไม่ถูกต้อง');
      // เปลี่ยนระดับการมองเห็นได้เฉพาะเจ้าของ — คนที่ได้สิทธิ์แก้ไขมาไม่ควรเปิดไฟล์
      // ของคนอื่นให้ทั้งบริษัทเห็นได้
      if (!found.access.share) return forbidden('เปลี่ยนระดับการมองเห็นได้เฉพาะเจ้าของไฟล์');
      data.visibility = body.visibility;
      if (found.type === 'file') data.isPrivate = body.visibility === 'private';
    }

    if (body.folderId !== undefined) {
      const moveError = await validateMove({ id, type: found.type, folderId: body.folderId, session });
      if (moveError) return badRequest(moveError);
      data.folderId = body.folderId || null;
      if (found.type === 'folder') {
        data.parentId = body.folderId || null;
        delete data.folderId;
      }
    }

    if (Object.keys(data).length === 0) return badRequest('ไม่มีข้อมูลที่เปลี่ยนแปลง');

    const updated =
      found.type === 'file'
        ? await prisma.document.update({ where: { id }, data })
        : await prisma.driveFolder.update({ where: { id }, data });

    await writeAudit({
      session,
      action: `drive.${found.type}.update`,
      entityType: found.type === 'file' ? 'document' : 'drive_folder',
      entityId: id,
      after: data,
      request,
    });

    return ok({
      node: found.type === 'file' ? { ...updated, fileSize: Number(updated.fileSize ?? 0) } : updated,
    });
  } catch (err) {
    return routeError('[api/drive/:id PATCH]', err);
  }
}

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request, 'document.view');
  if (response) return response;

  const { id } = await params;
  try {
    const found = await loadNode(id, session);
    if (!found) return notFound('ไม่พบรายการนี้');
    if (!found.access.write) return forbidden('ไม่มีสิทธิ์ลบรายการนี้');

    if (found.type === 'folder') {
      const inside = await prisma.document.count({ where: { folderId: id, deletedAt: null } });
      const subfolders = await prisma.driveFolder.count({ where: { parentId: id, deletedAt: null } });
      if (inside + subfolders > 0) {
        return badRequest(
          `โฟลเดอร์นี้ยังมีของอยู่ข้างใน (${inside} ไฟล์ · ${subfolders} โฟลเดอร์) — ย้ายออกหรือลบข้างในก่อน`
        );
      }
      await prisma.driveFolder.update({ where: { id }, data: { deletedAt: new Date() } });
    } else {
      await prisma.document.update({ where: { id }, data: { deletedAt: new Date() } });
    }

    await writeAudit({
      session,
      action: `drive.${found.type}.delete`,
      entityType: found.type === 'file' ? 'document' : 'drive_folder',
      entityId: id,
      before: { name: found.node.title ?? found.node.name },
      request,
    });

    return ok({ message: 'ลบแล้ว' });
  } catch (err) {
    return routeError('[api/drive/:id DELETE]', err);
  }
}

// ---------- ตัวช่วย -----------------------------------------------------------

async function toggleFavourite({ id, type, session, on }) {
  const key = type === 'file' ? { documentId: id } : { folderId: id };

  if (!on) {
    await prisma.driveFavourite.deleteMany({ where: { userId: session.sub, ...key } });
    return ok({ isFavourite: false });
  }

  await prisma.driveFavourite.upsert({
    where:
      type === 'file'
        ? { userId_documentId: { userId: session.sub, documentId: id } }
        : { userId_folderId: { userId: session.sub, folderId: id } },
    create: { userId: session.sub, ...key },
    update: {},
  });
  return ok({ isFavourite: true });
}

/**
 * ย้ายไปโฟลเดอร์ปลายทางได้ไหม
 *
 * กันสองอย่าง: ปลายทางที่เขียนไม่ได้ และการย้ายโฟลเดอร์เข้าไปในลูกหลานของตัวเอง
 * ซึ่งจะตัดกิ่งนั้นหลุดออกจากต้นไม้จนเข้าถึงไม่ได้อีก
 */
async function validateMove({ id, type, folderId, session }) {
  if (!folderId) return null; // ย้ายออกมาไว้ระดับบนสุด ทำได้เสมอ

  const target = await loadNode(folderId, session);
  if (!target || target.type !== 'folder') return 'ไม่พบโฟลเดอร์ปลายทาง';
  if (!target.access.write) return 'ไม่มีสิทธิ์ย้ายเข้าโฟลเดอร์นี้';

  if (type === 'folder') {
    if (folderId === id) return 'ย้ายโฟลเดอร์เข้าไปในตัวเองไม่ได้';

    const folders = await prisma.driveFolder.findMany({
      where: { companyId: session.companyId },
      select: { id: true, parentId: true },
    });
    const byId = new Map(folders.map((f) => [f.id, f]));

    let cursor = byId.get(folderId)?.parentId;
    for (let depth = 0; cursor && depth < 64; depth += 1) {
      if (cursor === id) return 'ย้ายโฟลเดอร์เข้าไปในโฟลเดอร์ลูกของตัวเองไม่ได้';
      cursor = byId.get(cursor)?.parentId;
    }
  }
  return null;
}
