/**
 * GET  /api/public/drive/:token            — ข้อมูลของลิงก์แชร์ (ไม่ต้องล็อกอิน)
 * POST /api/public/drive/:token            — { password } ปลดล็อกลิงก์ที่ตั้งรหัสไว้
 * GET  /api/public/drive/:token?download=1 — ดาวน์โหลดไฟล์และนับจำนวนครั้ง
 *
 * ปลายทางนี้เปิดให้คนนอกองค์กร จึงต้องระวังสามอย่าง:
 *   1. ค้นด้วย sha256 ของ token ไม่ใช่ตัว token — ฐานข้อมูลหลุดแล้วลิงก์ยังใช้ไม่ได้
 *   2. ตอบข้อมูลเท่าที่จำเป็นต่อการดาวน์โหลด ไม่บอกชื่อเจ้าของหรือโครงสร้างโฟลเดอร์
 *   3. **ไม่บอกความต่างระหว่าง "ไม่มีลิงก์นี้" กับ "ลิงก์ผิด"** เพื่อไม่ให้เดา token ได้
 */

import { prisma } from '@/lib/db';
import { sha256, verifyPassword } from '@/lib/auth';
import { linkStatus, fileKind } from '@/lib/drive';
import { resolveDownloadUrl, storageMode, readLocal, mimeFromKey } from '@/lib/storage';
import { ok, badRequest, notFound, fail, readJson, routeError } from '@/lib/json';

const GENERIC = 'ลิงก์นี้ใช้ไม่ได้ หรือถูกยกเลิกไปแล้ว';

export async function GET(request, { params }) {
  const { token } = await params;
  const download = new URL(request.url).searchParams.get('download') === '1';

  try {
    const link = await load(token);
    if (!link) return notFound(GENERIC);

    const status = linkStatus(link);
    if (!status.ok) return fail(status.message, status.reason === 'notFound' ? 404 : 410);

    // ลิงก์ที่ตั้งรหัสผ่านไว้ต้องปลดล็อกด้วย POST ก่อน — GET บอกได้แค่ว่าต้องใส่รหัส
    if (status.needsPassword) {
      return ok({ locked: true, kind: link.documentId ? 'file' : 'folder' });
    }

    return download ? serveDownload(link) : ok(describe(link));
  } catch (err) {
    return routeError('[api/public/drive GET]', err);
  }
}

export async function POST(request, { params }) {
  const { token } = await params;
  const body = await readJson(request);

  try {
    const link = await load(token);
    if (!link) return notFound(GENERIC);

    const status = linkStatus(link);
    if (!status.ok) return fail(status.message, 410);

    if (link.passwordHash) {
      const okPassword = await verifyPassword(String(body?.password ?? ''), link.passwordHash);
      if (!okPassword) return badRequest('รหัสผ่านไม่ถูกต้อง');
    }

    return ok(describe(link));
  } catch (err) {
    return routeError('[api/public/drive POST]', err);
  }
}

// ---------- ตัวช่วย -----------------------------------------------------------

function load(token) {
  return prisma.documentLink.findUnique({
    where: { tokenHash: sha256(String(token ?? '')) },
    include: {
      document: {
        select: { id: true, title: true, mimeType: true, fileSize: true, storageKey: true, deletedAt: true },
      },
      folder: {
        select: { id: true, name: true, deletedAt: true },
      },
    },
  });
}

/** ข้อมูลที่ปลอดภัยพอจะส่งให้คนนอก */
function describe(link) {
  if (link.document) {
    if (link.document.deletedAt) return { error: GENERIC };
    return {
      locked: false,
      kind: 'file',
      file: {
        title: link.document.title,
        mimeType: link.document.mimeType,
        size: Number(link.document.fileSize ?? 0),
        kind: fileKind(link.document.mimeType, link.document.title),
      },
      expiresAt: link.expiresAt,
      remaining:
        link.maxDownloads != null ? Math.max(0, link.maxDownloads - link.downloadCount) : null,
    };
  }

  return {
    locked: false,
    kind: 'folder',
    folder: { name: link.folder?.name ?? 'โฟลเดอร์' },
    expiresAt: link.expiresAt,
  };
}

/**
 * ส่งไฟล์ให้ดาวน์โหลด แล้วนับครั้ง
 *
 * นับ **ก่อน** ส่งไฟล์ ไม่ใช่หลัง — ถ้าผู้ใช้ปิดหน้าต่างกลางคันการนับที่ทำทีหลัง
 * จะไม่เกิดขึ้น ทำให้ลิงก์ที่จำกัดจำนวนครั้งถูกใช้ได้เกินที่ตั้งไว้
 */
async function serveDownload(link) {
  if (!link.document || link.document.deletedAt) return notFound(GENERIC);

  await prisma.documentLink.update({
    where: { id: link.id },
    data: { downloadCount: { increment: 1 }, lastAccessAt: new Date() },
  });

  const key = link.document.storageKey;

  // โหมด R2 ส่ง presigned URL ให้เบราว์เซอร์ไปโหลดตรง ไฟล์ไม่ไหลผ่าน Node
  if (storageMode() === 'r2') {
    return Response.redirect(resolveDownloadUrl(key), 302);
  }

  // โหมดพัฒนา ไฟล์อยู่บนดิสก์ — ต้องส่งเนื้อไฟล์เอง เพราะ /api/files/* ต้องล็อกอิน
  // ส่วนคนที่เปิดลิงก์แชร์ไม่มีบัญชีในระบบ
  try {
    const buffer = await readLocal(key);
    return new Response(buffer, {
      headers: {
        'content-type': mimeFromKey(key),
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(link.document.title)}`,
        'cache-control': 'no-store',
      },
    });
  } catch {
    return notFound('ไม่พบไฟล์นี้');
  }
}
