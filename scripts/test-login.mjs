/**
 * บัญชีทดสอบชั่วคราวสำหรับสคริปต์ตรวจระบบ
 *
 * เดิมสคริปต์ล็อกอินด้วยรหัสผู้ดูแลที่ฝังไว้ พอผู้ใช้เปลี่ยนรหัสจริง สคริปต์ก็ล้มทั้งชุด
 * โดยรายงานว่า "ฟีเจอร์พัง" ทั้งที่พังแค่การเข้าสู่ระบบ — ตรงนี้จึงสร้างบัญชี owner
 * ของตัวเองในฐานข้อมูล ใช้เสร็จแล้วลบทิ้ง ไม่ต้องพึ่งรหัสของใคร
 */

import pg from 'pg';
import bcrypt from 'bcryptjs';

const PASSWORD = 'Check2569test';

/** เปิดการเชื่อมต่อฐานข้อมูลด้วยค่าเดียวกับที่แอปใช้ */
export function openDb() {
  const url = new URL(process.env.DATABASE_URL);
  url.searchParams.delete('sslmode');
  return new pg.Client({
    connectionString: url.toString(),
    ssl: { rejectUnauthorized: false },
  });
}

/**
 * สร้างบัญชี owner ชั่วคราวแล้วล็อกอิน
 *
 * @param {string} base URL ของเซิร์ฟเวอร์ที่กำลังรันอยู่
 * @param {{ prefix?: string, companyCode?: string }} options
 * @returns {Promise<{ cookie: string, email: string, companyId: string, cleanup: () => Promise<void> }>}
 */
export async function loginAsTestOwner(base, { prefix = 'check', companyCode } = {}) {
  const db = openDb();
  await db.connect();

  const pattern = `${prefix}-%@example.com`;

  /**
   * เก็บกวาดของที่ค้างจากรอบก่อนที่ตายกลางคัน ก่อนจะลบบัญชี
   *
   * บัญชีทดสอบที่เคยสร้างเอกสารขายไว้จะลบไม่ออก เพราะ sales_documents.createdById
   * ตั้ง RESTRICT ไว้ — รอบถัดไปจึงล้มตั้งแต่บรรทัดแรกด้วย error ของ foreign key
   * ที่อ่านแล้วไม่รู้ว่าเกี่ยวอะไรกับการเข้าสู่ระบบ
   */
  const { rows: stale } = await db.query(
    `SELECT d.id FROM sales_documents d JOIN users u ON u.id = d."createdById" WHERE u.email LIKE $1`,
    [pattern]
  );
  if (stale.length > 0) {
    const ids = stale.map((r) => r.id);
    await db.query(`DELETE FROM sales_payments WHERE "documentId" = ANY($1::uuid[])`, [ids]);
    await db.query(`DELETE FROM sales_document_items WHERE "documentId" = ANY($1::uuid[])`, [ids]);
    await db.query(`UPDATE sales_documents SET "convertedFromId" = NULL WHERE "convertedFromId" = ANY($1::uuid[])`, [ids]);
    await db.query(`DELETE FROM sales_documents WHERE id = ANY($1::uuid[])`, [ids]);
  }

  await db.query(`DELETE FROM users WHERE email LIKE $1`, [pattern]);

  /**
   * บริษัทตั้งต้นคือ RUSTY เหมือน test-accounts.mjs
   *
   * เดิมเรียงตามรหัสแล้วเอาตัวแรก ซึ่งได้ RR3000 ที่ไม่ได้จด VAT และไม่มีข้อมูล
   * ธุรกิจอยู่เลย — สคริปต์ที่ตรวจเรื่อง VAT หรือข้อมูลจริงจึงล้มโดยไม่มีอะไรผิด
   */
  const { rows } = companyCode
    ? await db.query(`SELECT id FROM companies WHERE code = $1`, [companyCode])
    : await db.query(
        `SELECT id FROM companies WHERE "isActive" ORDER BY (code = 'RUSTY') DESC, code LIMIT 1`
      );
  if (!rows[0]) throw new Error('ไม่พบบริษัทสำหรับสร้างบัญชีทดสอบ');
  const companyId = rows[0].id;

  const email = `${prefix}-${Date.now().toString().slice(-6)}@example.com`;
  await db.query(
    `INSERT INTO users (id, "companyId", email, "fullName", role, status, "passwordHash", "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, $2, 'บัญชีทดสอบระบบ', 'owner', 'active', $3, now(), now())`,
    [companyId, email, await bcrypt.hash(PASSWORD, 10)]
  );

  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const cookie = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  if (!cookie) {
    await db.query(`DELETE FROM users WHERE email = $1`, [email]);
    await db.end();
    throw new Error(`เข้าสู่ระบบด้วยบัญชีทดสอบไม่สำเร็จ (HTTP ${res.status})`);
  }

  return {
    cookie,
    email,
    companyId,
    db,
    async cleanup() {
      await db.query(`DELETE FROM users WHERE email LIKE $1`, [pattern]);
      await db.end();
    },
  };
}
