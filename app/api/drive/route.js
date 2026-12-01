/**
 * GET  /api/drive?view=all&folderId=…&q=… — รายการในไดรฟ์ตามมุมมองที่เลือก
 * POST /api/drive                          — สร้างโฟลเดอร์ หรือบันทึกไฟล์ที่อัปโหลดเสร็จแล้ว
 *
 * ไฟล์ถูกอัปโหลดขึ้น R2 ตรงจากเบราว์เซอร์ (ดู /api/files/target) แล้วค่อยเรียก
 * ปลายทางนี้เพื่อบันทึก metadata — ไฟล์ขนาดใหญ่จึงไม่ไหลผ่าน Node
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { validateName } from '@/lib/drive';
import { listDrive, loadNode } from '@/lib/drive-query';
import { writeAudit } from '@/lib/audit';
import { ok, created, badRequest, forbidden, readJson, routeError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'document.view');
  if (response) return response;

  const { searchParams } = new URL(request.url);

  try {
    const result = await listDrive(session, {
      view: searchParams.get('view') ?? 'all',
      folderId: searchParams.get('folderId') || undefined,
      q: searchParams.get('q') || undefined,
      ownerId: searchParams.get('ownerId') || undefined,
    });

    if (result.error) return forbidden(result.error);
    return ok(result);
  } catch (err) {
    return routeError('[api/drive GET]', err);
  }
}

export async function POST(request) {
  const { session, response } = await authorize(request, 'document.upload');
  if (response) return response;

  const body = await readJson(request);
  if (!body) return badRequest('ไม่มีข้อมูลที่จะบันทึก');

  return body.kind === 'folder' ? createFolder(session, body, request) : createFile(session, body, request);
}

async function createFolder(session, body, request) {
  const invalid = validateName(body.name);
  if (invalid) return badRequest(invalid);

  try {
    // สร้างในโฟลเดอร์ของคนอื่นได้ก็ต่อเมื่อถูกแชร์มาแบบแก้ไขได้
    if (body.parentId) {
      const parent = await loadNode(body.parentId, session);
      if (!parent || parent.type !== 'folder') return badRequest('ไม่พบโฟลเดอร์แม่');
      if (!parent.access.write) return forbidden('ไม่มีสิทธิ์สร้างโฟลเดอร์ในที่นี้');
    }

    const folder = await prisma.driveFolder.create({
      data: {
        companyId: session.companyId,
        ownerUserId: session.sub,
        parentId: body.parentId || null,
        name: body.name.trim(),
        colorHex: body.colorHex || null,
        visibility: 'private',
      },
    });

    await writeAudit({
      session,
      action: 'drive.folder.create',
      entityType: 'drive_folder',
      entityId: folder.id,
      after: { name: folder.name },
      request,
    });

    return created({ folder });
  } catch (err) {
    return routeError('[api/drive POST folder]', err);
  }
}

async function createFile(session, body, request) {
  const invalid = validateName(body.title);
  if (invalid) return badRequest(invalid);
  if (!body.storageKey) return badRequest('ยังไม่ได้อัปโหลดไฟล์');

  try {
    if (body.folderId) {
      const parent = await loadNode(body.folderId, session);
      if (!parent || parent.type !== 'folder') return badRequest('ไม่พบโฟลเดอร์ปลายทาง');
      if (!parent.access.write) return forbidden('ไม่มีสิทธิ์อัปโหลดเข้าโฟลเดอร์นี้');
    }

    const file = await prisma.document.create({
      data: {
        companyId: session.companyId,
        title: body.title.trim(),
        category: 'general',
        storageKey: body.storageKey,
        mimeType: body.mimeType || null,
        fileSize: body.fileSize ? BigInt(Math.trunc(Number(body.fileSize))) : null,
        folderId: body.folderId || null,
        // เจ้าของคือคนที่อัปโหลด — ส่วน uploadedById บอกว่าใครกดปุ่ม
        // สองค่านี้ต่างกันเมื่อผู้ดูแลอัปโหลดแทนคนอื่นในภายหลัง
        ownerUserId: session.sub,
        uploadedById: session.sub,
        visibility: 'private',
        isPrivate: true,
        expiresAt: body.expiresAt ? new Date(`${body.expiresAt}T00:00:00.000Z`) : null,
      },
    });

    await writeAudit({
      session,
      action: 'drive.file.create',
      entityType: 'document',
      entityId: file.id,
      after: { title: file.title, size: Number(file.fileSize ?? 0) },
      request,
    });

    return created({ file: { ...file, fileSize: Number(file.fileSize ?? 0) } });
  } catch (err) {
    return routeError('[api/drive POST file]', err);
  }
}
