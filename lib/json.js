/**
 * JSON helpers for route handlers.
 *
 * Two Prisma types cannot survive `JSON.stringify` unaided:
 *   - BigInt  (file_size, video views) — throws "Do not know how to serialize"
 *   - Decimal (leave days, money)      — stringifies as an object, not a number
 *
 * `ok()` walks the payload once and normalises both, so every route can return
 * Prisma rows directly without each one remembering to convert.
 */

import { NextResponse } from 'next/server';

function normalise(value) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'bigint') return Number(value);
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(normalise);

  if (typeof value === 'object') {
    // Prisma Decimal and anything else exposing toNumber()
    if (typeof value.toNumber === 'function') return value.toNumber();
    if (typeof value.toJSON === 'function' && value.constructor?.name === 'Decimal') {
      return Number(value.toJSON());
    }
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = normalise(v);
    return out;
  }

  return value;
}

export function serialise(payload) {
  return normalise(payload);
}

export function ok(payload, init) {
  return NextResponse.json(normalise(payload), init);
}

export function created(payload) {
  return ok(payload, { status: 201 });
}

export function noContent() {
  return new NextResponse(null, { status: 204 });
}

export function fail(message, status = 400, extra) {
  return NextResponse.json({ error: message, ...(extra ?? {}) }, { status });
}

export const badRequest = (m = 'ข้อมูลไม่ถูกต้อง', extra) => fail(m, 400, extra);
export const unauthorized = (m = 'กรุณาเข้าสู่ระบบ') => fail(m, 401);
export const forbidden = (m = 'ไม่มีสิทธิ์ใช้งานส่วนนี้') => fail(m, 403);
export const notFound = (m = 'ไม่พบข้อมูล') => fail(m, 404);
export const conflict = (m = 'ข้อมูลซ้ำกับที่มีอยู่') => fail(m, 409);
export const serverError = (m = 'เกิดข้อผิดพลาดในระบบ') => fail(m, 500);

/**
 * ค่านี้เป็น uuid ที่ถูกรูปแบบหรือไม่
 *
 * ใช้กับหน้าเว็บที่รับ id จาก URL แล้วส่งเข้า Prisma ตรง ๆ — PostgreSQL ปฏิเสธค่าที่
 * ไม่ใช่ uuid ตั้งแต่ชั้นไดรเวอร์ ทำให้หน้าเว็บพังเป็น 500 ทั้งที่ความหมายคือ "ไม่พบ"
 * เช็คก่อน query แล้วเรียก notFound() เอง จะได้หน้า 404 ปกติ
 * (ฝั่ง route handler ใช้ routeError() ด้านล่างซึ่งดักที่ปลายทางแทน)
 */
export function isUuid(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/**
 * ตัวจบ catch ของ route ที่รับ id มาจาก URL
 *
 * PostgreSQL ปฏิเสธค่าที่ไม่ใช่รูปแบบ uuid ตั้งแต่ชั้นไดรเวอร์ (Prisma P2007/P2023)
 * ซึ่งแปลว่า URL ชี้ไปยังของที่ไม่มีอยู่จริง ไม่ใช่ระบบพัง — ตอบ 404 เหมือน id
 * ที่ถูกรูปแบบแต่หาไม่เจอ ไม่งั้นแค่พิมพ์ URL ผิดก็ได้ 500 พร้อม stack เต็มล็อก
 * (ตอนใช้ MySQL คอลัมน์ id เป็น CHAR(36) จึงไม่เคยเจอปัญหานี้)
 */
/**
 * ชื่อคอลัมน์ → ชื่อช่องที่ผู้ใช้เห็นบนหน้าจอ
 *
 * มีเฉพาะช่องที่จำกัดความยาวและผู้ใช้พิมพ์/วางเองได้ ซึ่งเป็นกลุ่มที่ยาวเกินได้จริง
 * ช่องที่ไม่อยู่ในตารางนี้จะใช้ข้อความกลางแทน — ดีกว่าโชว์ชื่อคอลัมน์ดิบ ๆ
 */
const FIELD_LABELS = {
  pickupLocation: 'จุดรับ (ต้นทาง)',
  pickupMapUrl: 'ลิงก์แผนที่จุดรับ',
  dropoffLocation: 'ปลายทาง',
  dropoffMapUrl: 'ลิงก์แผนที่ปลายทาง',
  category: 'หมวดงาน',
  customerName: 'ชื่อลูกค้า',
  customerPhone: 'เบอร์โทร',
  customerAddress: 'ที่อยู่ลูกค้า',
  title: 'ชื่อรายการ',
  name: 'ชื่อ',
  description: 'รายละเอียด',
  reason: 'เหตุผล',
  note: 'หมายเหตุ',
};

export function routeError(tag, err) {
  if (err?.code === 'P2007' || err?.code === 'P2023') return notFound();

  /**
   * P2002 = ชนคีย์ที่ห้ามซ้ำ ซึ่งเกือบทุกครั้งคือ "เลขที่เอกสารซ้ำ" หรือ "อีเมลซ้ำ"
   * — เป็นเรื่องของข้อมูล ไม่ใช่ระบบพัง ตอบ 500 ว่า "เกิดข้อผิดพลาดในระบบ" ทำให้
   * ทั้งผู้ใช้และคนแก้บั๊กมองไม่ออกว่าเกิดอะไรขึ้น (เคยกินเวลาไล่หาไปรอบหนึ่งแล้ว
   * ตอนใบเงินทดรองที่ถูกลบทำให้ระบบออกเลขซ้ำ) บอกชื่อฟิลด์ที่ชนไปเลยจะสั้นกว่ามาก
   */
  if (err?.code === 'P2002') {
    console.error(tag, err);
    const fields = [].concat(err?.meta?.target ?? []).join(', ');
    return conflict(fields ? `ข้อมูลซ้ำกับที่มีอยู่ (${fields})` : 'ข้อมูลซ้ำกับที่มีอยู่');
  }

  /**
   * P2000 = ข้อความยาวเกินความยาวของคอลัมน์
   *
   * เกิดจากผู้ใช้วางลิงก์แผนที่ยาว ๆ หรือรายการหลายบรรทัดลงช่องที่จำกัดความยาว
   * — เป็นเรื่องของข้อมูลที่กรอก ไม่ใช่ระบบพัง แต่เดิมตอบ 500 "เกิดข้อผิดพลาดในระบบ"
   * ซึ่งไม่มีทางเดาได้ว่าต้องไปแก้ช่องไหน (เจอจริง: เปิดทริปรถไม่ได้เพราะจุดรับยาวเกิน
   * 500 ตัวอักษร ผู้ใช้เห็นแค่ "เกิดข้อผิดพลาดในระบบ")
   */
  if (err?.code === 'P2000') {
    console.error(tag, err);
    const column = err?.meta?.column_name ?? err?.meta?.target ?? null;
    const label = column ? FIELD_LABELS[column] ?? column : null;
    return fail(
      label
        ? `ข้อความในช่อง "${label}" ยาวเกินไป — ตัดให้สั้นลงแล้วบันทึกใหม่`
        : 'มีข้อความบางช่องยาวเกินกว่าที่ระบบเก็บได้ — ตัดให้สั้นลงแล้วบันทึกใหม่',
      400
    );
  }

  /**
   * ไคลเอนต์ Prisma ไม่ตรงกับ schema — เกือบทุกครั้งคือ "ดีพลอยแล้วลืม prisma generate"
   *
   * โค้ดใหม่อ้างถึงคอลัมน์ที่เพิ่งเพิ่ม แต่ไคลเอนต์ใน node_modules ยังเป็นตัวเก่าที่
   * ไม่รู้จักคอลัมน์นั้น Prisma จึงตีกลับว่า "Unknown argument" ตั้งแต่ยังไม่ถึงฐานข้อมูล
   * อาการที่ผู้ใช้เห็นคือ 500 เปล่า ๆ ซึ่งชี้ไปผิดทางหมด (ไปไล่หาบั๊กในโค้ดทั้งที่โค้ดถูก)
   *
   * ป้องกันไว้แล้วที่ script `build` (prisma generate && next build) — ข้อความนี้ไว้
   * สำหรับเครื่องที่ยังรันบิลด์เก่าค้างอยู่
   */
  if (err?.name === 'PrismaClientValidationError' && /Unknown argument|Unknown field/i.test(err?.message ?? '')) {
    console.error(tag, 'Prisma client ไม่ตรงกับ schema — ต้องรัน `prisma generate` แล้วบิลด์ใหม่\n', err);
    return serverError(
      'ระบบยังไม่ได้อัปเดตโครงสร้างข้อมูลบนเซิร์ฟเวอร์ — ผู้ดูแลต้องรัน prisma generate แล้วบิลด์ใหม่'
    );
  }

  console.error(tag, err);
  return serverError();
}

/** Parse a JSON body, returning `null` instead of throwing on malformed input. */
export async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}
