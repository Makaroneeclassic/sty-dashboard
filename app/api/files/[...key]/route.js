/**
 * GET /api/files/company/<id>/<category>/<file>
 *
 * Serves a stored file. Access is checked here, not by obscurity of the key:
 * a caller may only read files under their own company prefix unless they are
 * management.
 *
 * โหมด R2 ตอบเป็น 302 ไปยัง URL ที่เซ็นแล้ว แทนที่จะส่งไบต์ผ่าน Node —
 * ทำให้ src ของรูปเป็น path คงที่ที่ฝังในหน้าเว็บได้ ต่างจาก presigned URL ตรง ๆ
 * ที่หมดอายุใน 15 นาทีและทำให้รูปในหน้าที่เปิดค้างไว้กลายเป็นรูปเสีย
 */

import { authorize, crossCompany } from '@/lib/session';
import { can } from '@/lib/rbac';
import { readLocal, mimeFromKey, storageMode, resolveDownloadUrl } from '@/lib/storage';
import { badRequest, forbidden, notFound } from '@/lib/json';
import { prisma } from '@/lib/db';

/**
 * หมวดที่ผู้ใช้ในบริษัทเดียวกันเปิดดูได้โดยไม่ต้องมีสิทธิ์เอกสาร
 *
 * รูปพนักงานและรูปสินค้าเป็นภาพประกอบของหน้าจอที่เขาเข้าถึงได้อยู่แล้ว
 * การบังคับ document.view จะทำให้พนักงานคลังเห็นหน้าคลังแต่รูปสินค้าขึ้นเป็นกากบาท
 */
const OPEN_PREFIXES = ['photos/'];

export async function GET(request, { params }) {
  const { session, response } = await authorize(request);
  if (response) return response;

  const { key: segments } = await params;
  const key = (segments ?? []).map(decodeURIComponent).join('/');
  if (!key) return badRequest('ไม่พบ storage key');

  /**
   * ไฟล์ของบริษัทอื่นเปิดได้เมื่อสิทธิ์ครอบทั้งเครือ — ตัดสินจากสิทธิ์ ไม่ใช่ชื่อ role
   *
   * เดิมเช็ค `role !== 'management'` ตายตัว ทำให้เจ้าของระบบ (role = owner) เปิด
   * ไฟล์ของอีกบริษัทในเครือไม่ได้เลย ทั้งที่เห็นรายการที่อ้างถึงไฟล์นั้นอยู่ตรงหน้า
   * (เจอจริง: กดดูบิลเบิกจ่ายของ รวย3000ล้าน แล้วขึ้น "ไม่มีสิทธิ์ใช้งานส่วนนี้")
   *
   * ใช้ document.view เป็นเกณฑ์เพราะเป็นสิทธิ์เดียวกับที่ด่านถัดไปใช้อยู่แล้ว
   */
  const own = key.startsWith(`company/${session.companyId}/`);
  /**
   * ไฟล์ของเอกสารที่ตัวเองเป็นเจ้าของ เปิดได้แม้จะอยู่ใต้โฟลเดอร์บริษัทอื่น
   *
   * ใบเบิก/เงินทดรอง/ใบขอซื้อขอในนามบริษัทอื่นในเครือได้ ไฟล์จึงถูกเก็บใต้บริษัทเจ้าของ
   * เอกสาร — พนักงาน รวย3000 ที่เบิกในนาม ออร์บิท ต้องยังเปิดใบเสร็จของตัวเองได้
   * (ผู้อนุมัติของบริษัทเจ้าของเอกสารผ่านด่าน `own` อยู่แล้ว)
   */
  const rest = key.replace(/^company\/[^/]+\//, '');
  /**
   * สเตทเม้นธนาคารตัดสินด้วยสิทธิ์ห้องผู้ตรวจบัญชี ไม่ใช่สิทธิ์เอกสารทั่วไป
   * — คนที่เห็นรายการสเตทเม้นในห้องผู้ตรวจต้องเปิดไฟล์ได้เสมอ
   */
  const statement =
    rest.startsWith('statements/') &&
    can(session, 'accounting.view') &&
    (own || crossCompany(session, 'accounting.view'));
  const mine = !statement && !own && !crossCompany(session, 'document.view') && (await ownsDocumentFile(session, key));
  if (!statement && !own && !mine && !crossCompany(session, 'document.view')) return forbidden();

  const open = OPEN_PREFIXES.some((p) => rest.startsWith(p));
  if (!statement && !open && !mine && !can(session, 'document.view')) return forbidden();

  /**
   * `?proxy=1` — ส่งไบต์ผ่านเซิร์ฟเวอร์เราแทนการ 302 ไป R2
   *
   * ปกติการ redirect ดีกว่า (ไม่กินแบนด์วิดท์ของแอป) แต่ใช้กับ <img crossOrigin>
   * ไม่ได้ เพราะปลายทางเป็นคนละโดเมนและบัคเก็ตไม่ได้ตั้ง CORS ให้โดเมนนี้ —
   * เบราว์เซอร์จึงบล็อกรูปเงียบ ๆ (onerror) ผลคือลายเซ็นดิจิทัลหายไปจากไฟล์ JPG
   * ที่วาดด้วย canvas ทั้งที่บนหน้าเว็บ (ซึ่งเป็น <img> ธรรมดา) ขึ้นปกติ
   *
   * ถ้าไม่ตั้ง crossOrigin เลย รูปจะขึ้นแต่ canvas กลายเป็น tainted แล้ว toBlob()
   * โยน error ทั้งใบ — ทางนี้จึงเป็นทางเดียวที่ได้ทั้งรูปและไฟล์
   */
  const search = new URL(request.url).searchParams;
  const proxy = search.get('proxy') === '1';

  /**
   * `?download=1&name=…` — บังคับให้เบราว์เซอร์บันทึกไฟล์ลงเครื่องด้วยชื่อที่อ่านออก
   *
   * แอตทริบิวต์ download ของ <a> ใช้ไม่ได้กับลิงก์ที่ 302 ไปโดเมนของ R2 —
   * เบราว์เซอร์จะเพิกเฉยแล้วเปิด PDF ในแท็บแทน และชื่อไฟล์ที่ได้คือ key สุ่ม ๆ
   * จึงต้องส่งไบต์ผ่านเราพร้อม content-disposition: attachment
   */
  const download = search.get('download') === '1';
  const disposition = download
    ? `attachment; filename*=UTF-8''${encodeURIComponent(downloadName(search.get('name'), key))}`
    : null;

  try {
    if (storageMode() !== 'local' && !proxy && !download) {
      return Response.redirect(resolveDownloadUrl(key), 302);
    }

    if (storageMode() !== 'local') {
      const upstream = await fetch(resolveDownloadUrl(key));
      if (!upstream.ok) return notFound('ไม่พบไฟล์นี้');
      return new Response(upstream.body, {
        headers: {
          'content-type': upstream.headers.get('content-type') || mimeFromKey(key),
          'cache-control': 'private, max-age=300',
          ...(disposition ? { 'content-disposition': disposition } : {}),
        },
      });
    }

    const buffer = await readLocal(key);
    return new Response(buffer, {
      headers: {
        'content-type': mimeFromKey(key),
        'cache-control': 'private, max-age=300',
        'content-disposition':
          disposition ?? `inline; filename="${encodeURIComponent(key.split('/').pop())}"`,
      },
    });
  } catch {
    return notFound('ไม่พบไฟล์นี้');
  }
}

/** ชื่อไฟล์ตอนดาวน์โหลด — ใช้ชื่อเอกสารที่ผู้ใช้ตั้ง และเติมนามสกุลจริงจาก key ถ้ายังไม่มี */
function downloadName(name, key) {
  const fallback = key.split('/').pop();
  const clean = (name ?? '').replace(/[\\/:*?"<>|\r\n]+/g, ' ').trim();
  if (!clean) return fallback;
  const ext = fallback.match(/\.[a-z0-9]{1,6}$/i)?.[0] ?? '';
  return ext && !clean.toLowerCase().endsWith(ext.toLowerCase()) ? `${clean}${ext}` : clean;
}

/**
 * key นี้เป็นไฟล์แนบของเอกสารที่ผู้ใช้เป็นเจ้าของไหม (ใบเบิก · เงินทดรอง · ใบขอซื้อ)
 * ค้นตามคอลัมน์ไฟล์ทุกช่องของสามโมดูล — เรียกเฉพาะกรณีไฟล์อยู่นอกบริษัทของผู้ใช้
 */
async function ownsDocumentFile(session, key) {
  const me = session.employeeId;
  if (!me) return false;
  const [claim, claimFile, advance, advanceFile, advanceItem, purchase] = await Promise.all([
    prisma.expenseClaim.count({ where: { employeeId: me, OR: [{ receiptKey: key }, { payeeIdCardKey: key }] } }),
    prisma.expenseReceipt.count({ where: { fileKey: key, claim: { employeeId: me } } }),
    prisma.cashAdvance.count({ where: { requesterId: me, OR: [{ paidSlipKey: key }, { settlementSlipKey: key }] } }),
    prisma.cashAdvanceItemReceipt.count({ where: { fileKey: key, item: { advance: { requesterId: me } } } }),
    prisma.cashAdvanceItem.count({ where: { advance: { requesterId: me }, OR: [{ receiptKey: key }, { payeeIdCardKey: key }] } }),
    prisma.purchaseRequest.count({
      where: { requesterId: me, OR: [{ attachmentKey: key }, { paymentSlipKey: key }, { receiptKey: key }] },
    }),
  ]);
  return claim + claimFile + advance + advanceFile + advanceItem + purchase > 0;
}
