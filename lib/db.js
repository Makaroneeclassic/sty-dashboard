/**
 * Prisma client singleton — PostgreSQL 18 บน DigitalOcean
 *
 * Prisma 7 ใช้ driver adapter: connection string ไม่ได้อยู่ใน schema.prisma
 * แต่ถูกส่งให้ PrismaClient ที่นี่ การ cache ไว้บน `globalThis` กันไม่ให้
 * hot reload ของ Next เปิด connection pool ใหม่ทุกครั้งที่แก้ไฟล์
 *
 * เรื่อง SSL: DigitalOcean เซ็นใบรับรองด้วย CA ของตัวเอง ซึ่งไม่มีใน trust store
 * ของ Node — ถ้าปล่อยให้ตรวจแบบเต็มรูปแบบจะต่อไม่ติด ทางที่ถูกต้องคือดาวน์โหลด
 * ca-certificate.crt จากหน้า cluster แล้วตั้ง DATABASE_CA_CERT ชี้ไปที่ไฟล์นั้น
 * ระบบจะตรวจสอบใบรับรองจริง ถ้าไม่ได้ตั้ง จะยังเข้ารหัสการเชื่อมต่ออยู่แต่ไม่ตรวจ
 * ใบรับรอง — ใช้ได้ระหว่างพัฒนา แต่ควรใส่ CA ก่อนขึ้น production
 */

import { readFileSync } from 'fs';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const globalForPrisma = globalThis;

/** ตัวเลือก SSL ที่ใช้ทั้งกับ Prisma และสคริปต์ย้ายข้อมูล */
export function sslOptions() {
  // ฐานในเครื่อง (Postgres ใน Docker) ไม่มี TLS — ใส่ sslmode=disable ใน DATABASE_URL เพื่อปิด
  if (/[?&]sslmode=disable\b/.test(process.env.DATABASE_URL || '')) return false;
  const caPath = process.env.DATABASE_CA_CERT;
  if (caPath) {
    try {
      return { ca: readFileSync(caPath, 'utf8'), rejectUnauthorized: true };
    } catch (err) {
      console.warn(`[db] อ่าน DATABASE_CA_CERT ไม่ได้ (${err.message}) — ข้ามการตรวจใบรับรอง`);
    }
  }
  return { rejectUnauthorized: false };
}

/**
 * connection string ที่ตัด `sslmode` ออกแล้ว
 *
 * pg เวอร์ชันใหม่ตีความ sslmode=require เป็น verify-full และค่านั้น **ทับ**
 * ตัวเลือก ssl ที่ส่งเข้ามาเป็น object ทำให้ต่อ DigitalOcean ไม่ได้
 * ("self-signed certificate in certificate chain") เพราะ CA ของเขาไม่ได้อยู่
 * ใน trust store ของ Node
 *
 * เราจึงตัด sslmode ออกจาก URL แล้วคุมเรื่อง TLS ผ่าน sslOptions() ที่เดียว
 * — ส่วน DATABASE_URL ยังคง sslmode=require ไว้ เพราะ Prisma CLI (Rust) อ่าน
 * ค่านั้นแล้วเข้ารหัสให้ถูกต้องโดยไม่บังคับ verify-full
 */
export function pgConnectionString(raw = process.env.DATABASE_URL) {
  if (!raw) throw new Error('DATABASE_URL is not set');
  const url = new URL(raw);
  url.searchParams.delete('sslmode');
  return url.toString();
}

/**
 * ขนาด connection pool
 *
 * ฐานข้อมูลแพ็กเกจนี้ให้ 25 การเชื่อมต่อ กันไว้ให้ superuser 3 เหลือใช้จริง 22
 * ซึ่งต้องแบ่งกันระหว่างเซิร์ฟเวอร์จริง เครื่องที่ใช้พัฒนา งานตามเวลา (pg_cron)
 * และสคริปต์ตรวจระบบ
 *
 * เดิมตั้ง 10 ต่อหนึ่งอินสแตนซ์ — พอเปิดพร้อมกันสองที่ก็กินไป 20 จาก 22 แล้ว
 * ผลคือ query ต้องรอคิวขอ connection ทุกครั้ง หน้าเว็บเลยหน่วงตอนสลับเมนู
 * และถ้าเต็มจริงจะได้ error "remaining connection slots are reserved…"
 *
 * ตั้งต่ำเกินไปก็ช้าเหมือนกัน — หน้าแรกยิง query ขนานกันหลายสิบตัว ถ้า pool เล็ก
 * มันจะทยอยวิ่งทีละชุดแทนที่จะวิ่งพร้อมกัน วัดจริงบนเครื่องพัฒนา: pool 5 ใช้ 828 ms
 * ส่วน pool 9 ใช้ 642 ms — 9 จึงเป็นจุดที่พอดีกับเพดาน 22 ช่อง
 *
 * ปรับได้ด้วย DATABASE_POOL_MAX ใน .env เผื่อวันหลังย้ายไปแพ็กเกจที่ใหญ่ขึ้น
 */
const POOL_MAX = Math.max(2, Number(process.env.DATABASE_POOL_MAX) || 9);

function createClient() {
  const adapter = new PrismaPg({
    connectionString: pgConnectionString(),
    ssl: sslOptions(),
    max: POOL_MAX,
    // ฐานข้อมูลอยู่คนละภูมิภาค — ให้เวลาจับมือ TLS นานกว่าค่าเริ่มต้นเล็กน้อย
    connectionTimeoutMillis: 15_000,
    // คืน connection ที่ไม่ได้ใช้เร็วขึ้น เพื่อให้อีกอินสแตนซ์หยิบไปใช้ต่อได้
    idleTimeoutMillis: 10_000,
  });

  const base = new PrismaClient({
    adapter,
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

  return base.$extends(hideDeleted).$extends(countQueries);
}

/**
 * นับจำนวน query ต่อหนึ่งคำขอ — เปิดด้วย DATABASE_LOG_QUERIES=1
 *
 * หน้าเว็บที่ช้ามักไม่ได้ช้าเพราะ query ตัวไหนตัวหนึ่ง แต่ช้าเพราะยิงหลายสิบครั้ง
 * ต่อกันเป็นทอด ๆ — ตัวเลข "กี่ครั้ง" คือสิ่งที่บอกว่าควรไปแก้ตรงไหน แต่หาไม่ได้
 * จากภายนอก เพราะทุกอย่างเกิดในคำขอเดียว
 *
 * ปิดไว้เป็นค่าตั้งต้น การนับทุกคำขอบนเซิร์ฟเวอร์จริงไม่คุ้มกับสิ่งที่ได้
 */
const countQueries = {
  name: 'countQueries',
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        if (process.env.DATABASE_LOG_QUERIES !== '1') return query(args);
        const started = Date.now();
        const result = await query(args);
        console.log(`[q] ${model}.${operation} ${Date.now() - started}ms`);
        return result;
      },
    },
  },
};

/**
 * ตารางที่ลบแบบกู้คืนได้ (ประทับ deletedAt แทนการลบจริง)
 *
 * ชื่อเป็นแบบที่ Prisma ส่งมาใน extension คือ PascalCase
 */
const SOFT_DELETE_MODELS = new Set([
  'User', 'Document', 'DriveFolder', 'Video', 'PurchaseRequest', 'BusinessJob',
  'SalesDocument', 'AiConversation', 'CtrCustomer', 'CtrCustomerAddress', 'CtrSupplier',
  'CtrMaterial', 'CtrInventoryLot', 'CtrMenu', 'CtrQuotation', 'CtrOrder',
  'CtrOrderOtherCost', 'CtrPayment', 'CtrDriver', 'CtrVehicle', 'CtrRecurringOrderTemplate',
  'LeaveRequest', 'ExpenseClaim', 'CashAdvance', 'OvertimeRequest', 'VenueBooking',
  'MarketingProject', 'InventoryItem', 'Attendance', 'CalendarEvent', 'VanTrip',
  'VanBooking', 'VanCustomer', 'VanCar', 'VanDriver', 'VanMaintenance', 'Employee',
  'PayrollPeriod',
]);

/** คำสั่งอ่านที่ต้องซ่อนของที่ถูกลบ — findUnique ไม่รวม เพราะ where รับได้เฉพาะคีย์ยูนีก */
const READ_OPERATIONS = new Set(['findMany', 'findFirst', 'findFirstOrThrow', 'count', 'aggregate', 'groupBy']);

/**
 * ซ่อนรายการที่ถูกลบออกจากทุกการอ่าน โดยอัตโนมัติ
 *
 * ทางเลือกอีกทางคือไล่เติม `deletedAt: null` ในทุก query เอง ซึ่งตอนตรวจพบว่ามี
 * 117 จุด — และจุดที่ลืมจะไม่แสดง error อะไรเลย มีแต่อาการ "ลบแล้วไม่หาย"
 * ที่ไล่หายากมาก การดักตรงนี้ที่เดียวจึงกันพลาดได้ทั้งหมด รวมถึงโค้ดที่เขียนทีหลัง
 *
 * ผู้เรียกที่อยากเห็นของที่ถูกลบ (เช่น ปลายทางกู้คืน) ระบุ deletedAt มาเองได้
 * — ถ้ามีเงื่อนไขนี้อยู่แล้วจะไม่ถูกทับ
 */
const hideDeleted = {
  name: 'hideSoftDeleted',
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        if (!SOFT_DELETE_MODELS.has(model) || !READ_OPERATIONS.has(operation)) {
          return query(args);
        }
        const where = args.where ?? {};
        // เคารพเงื่อนไขที่ผู้เรียกระบุมาเอง ไม่ว่าจะขอเฉพาะของที่ลบแล้วหรือขอทั้งหมด
        if ('deletedAt' in where) return query(args);
        return query({ ...args, where: { ...where, deletedAt: null } });
      },
    },
  },
};

/**
 * กระจายลงใน where เพื่อ **ปิด** การซ่อนของที่ถูกลบสำหรับ query นั้น
 *
 *   where: { companyId, requestNo: { startsWith: prefix }, ...INCLUDING_DELETED }
 *
 * ที่ต้องมีเพราะตัวออกเลขที่เอกสารทุกตัวถามว่า "เลขสูงสุดที่ **มีอยู่จริงในตาราง**
 * คืออะไร" ไม่ใช่ "เลขสูงสุดที่ยังไม่ถูกลบ" — แถวที่ลบแบบกู้คืนได้ยังกินเลขนั้นอยู่
 * และยังคา unique key อยู่ ถ้ามองไม่เห็นมันจะออกเลขซ้ำแล้วบันทึกไม่ผ่านทั้งใบ
 * (อาการจริง: ลบใบ CA-2569-0001 ทิ้ง แล้วขอเบิกใบใหม่ไม่ได้อีกเลย ขึ้นแค่
 * "เกิดข้อผิดพลาดในระบบ" เพราะ P2002 ถูกกลืนเป็น 500)
 *
 * `undefined` ทำให้ Prisma มองว่า "ไม่ได้ระบุเงื่อนไขนี้" แต่คีย์ยังอยู่ในอ็อบเจกต์
 * ตัวส่วนขยายด้านบนจึงเห็นว่าผู้เรียกจัดการ deletedAt เองแล้วและไม่เติม `null` ให้
 */
export const INCLUDING_DELETED = { deletedAt: undefined };

export const prisma = globalForPrisma.__officePrisma ?? createClient();

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.__officePrisma = prisma;
}

export default prisma;
