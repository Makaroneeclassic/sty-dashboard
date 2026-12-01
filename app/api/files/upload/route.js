/**
 * POST /api/files/upload?key=company/<id>/videos/<uuid>.mp4
 *
 * ทางเดินของไฟล์มีสองแบบ:
 *   1. **ยิงตรงไป R2** ด้วย presigned URL — ทางหลัก ไฟล์ไม่ผ่าน Node เลย
 *      (วิดีโอ 2 GB ไม่ควรวิ่งผ่านเซิร์ฟเวอร์แค่เพื่อไปที่เก็บ)
 *   2. **ผ่านปลายทางนี้** — ใช้สองกรณี: ยังไม่ได้ตั้งค่า R2 (เขียนลงดิสก์) และ
 *      กรณีที่บัคเก็ต R2 ยังไม่ได้ตั้ง CORS ทำให้เบราว์เซอร์ยิงตรงไม่ได้
 *      (เบราว์เซอร์บล็อกตั้งแต่ก่อนออกเครื่อง เห็นแค่ "อัปโหลดไม่สำเร็จ")
 *
 * The key is issued by lib/storage.buildKey() and is checked here to make sure
 * it belongs to the caller's company before anything is written to disk.
 */

import { authorize, can } from '@/lib/session';
import { writeLocal, putObject, storageMode, mimeFromKey, MAX_VIDEO_MB, verifyUploadKey } from '@/lib/storage';
import { ok, badRequest, forbidden, serverError } from '@/lib/json';

export async function POST(request) {
  const { session, response } = await authorize(request);
  if (response) return response;

  const params = new URL(request.url).searchParams;
  const key = params.get('key');
  if (!key) return badRequest('ไม่พบ storage key');

  /**
   * เขียนได้เมื่อ key อยู่ใต้บริษัทของผู้ใช้ หรือเป็น key ที่ /api/files/target ออกให้
   * (มีลายเซ็นที่ยังไม่หมดอายุ) — แบบหลังคือไฟล์ของเอกสารที่ขอในนามบริษัทอื่นในเครือ
   *
   * key ที่ไม่ได้ออกจากระบบและไม่ใช่ของบริษัทตัวเองยังถูกปฏิเสธเหมือนเดิม
   * บริษัทหนึ่งจึงเขียนทับโฟลเดอร์ของอีกบริษัทด้วยการแก้ query string เองไม่ได้
   */
  const ownPrefix = key.startsWith(`company/${session.companyId}/`);
  const issued = verifyUploadKey(key, params.get('exp'), params.get('sig'));
  /**
   * ไม่มี document.upload ก็เขียนได้เมื่อ key มีลายเซ็นจากปลายทางที่ตรวจสิทธิ์ของงานนั้นแล้ว
   * — เช่นผู้ตรวจบัญชีอัปโหลดสเตทเม้นผ่าน /api/accounting/statements (สิทธิ์ statement.upload)
   */
  if (!issued && !can(session, 'document.upload')) return forbidden();
  if (!ownPrefix && !issued && session.role !== 'management') {
    return forbidden('storage key ไม่ตรงกับบริษัทของผู้ใช้');
  }
  if (!/^company\/[0-9a-f-]{36}\//i.test(key) || key.includes('..')) {
    return badRequest('storage key ไม่ถูกต้อง');
  }

  try {
    const buffer = Buffer.from(await request.arrayBuffer());
    if (buffer.byteLength === 0) return badRequest('ไฟล์ว่างเปล่า');
    if (buffer.byteLength > MAX_VIDEO_MB * 1024 * 1024) {
      return badRequest(`ไฟล์ใหญ่เกิน ${MAX_VIDEO_MB} MB`);
    }

    // โหมด R2: เขียนขึ้นที่เก็บผ่านเซิร์ฟเวอร์ ใช้เมื่อเบราว์เซอร์ยิงตรงไป R2 ไม่ได้
    // (บัคเก็ตยังไม่ได้ตั้ง CORS) — ช้ากว่าทางตรงแต่ทำงานได้ทันที
    if (storageMode() === 'r2') {
      /**
       * ชนิดไฟล์ถอยไปดูนามสกุลของ key เมื่อคำขอไม่ได้บอกมา
       *
       * ไฟล์ที่เก็บเป็น application/octet-stream จะถูกเบราว์เซอร์บังคับดาวน์โหลด
       * แทนที่จะเปิดดูในหน้าเว็บ — กันไว้ที่นี่อีกชั้นเผื่อผู้เรียกลืมส่ง header มา
       * ไม่ว่าจะมาจากหน้าไหนของระบบ (ดู mimeFromKey)
       */
      const header = request.headers.get('content-type');
      const contentType =
        header && header !== 'application/octet-stream' ? header : mimeFromKey(key);
      await putObject(key, buffer, contentType);
    } else {
      await writeLocal(key, buffer);
    }
    return ok({ key, size: buffer.byteLength, via: storageMode() });
  } catch (err) {
    console.error('[api/files/upload]', err);
    return serverError('อัปโหลดไฟล์ไม่สำเร็จ');
  }
}

// Video files are large; opt this route out of any body-size assumptions.
export const maxDuration = 300;
