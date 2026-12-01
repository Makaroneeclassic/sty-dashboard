/**
 * บัญชีประจำสำหรับสคริปต์ตรวจระบบ
 *
 * เดิมทุกสคริปต์ล็อกอินด้วย admin@office.local / admin123 ที่ฝังไว้ในโค้ด พอผู้ใช้
 * เปลี่ยนรหัสของบัญชีจริง สคริปต์ทั้งชุดก็ล้มพร้อมกัน โดยรายงานออกมาเหมือนฟีเจอร์พัง
 * ทั้งที่พังแค่ขั้นเข้าสู่ระบบ — และไม่มีทางแก้นอกจากไปรื้อรหัสของผู้ใช้
 *
 * ไฟล์นี้จึงสร้างบัญชีของการทดสอบเอง (owner หนึ่ง employee หนึ่ง) ในบริษัทเดียวกับ
 * ที่สคริปต์เดิมใช้ แล้วตั้งรหัสให้รู้แน่นอน บัญชีจริงของผู้ใช้ไม่ถูกแตะเลย
 *
 * การ import ไฟล์นี้ทำให้บัญชีถูกสร้าง/รีเซ็ตรหัสให้ก่อนเสมอ เพราะ ES module
 * ประเมิน dependency จนจบก่อนตัวที่ import — สคริปต์จึงเพียงแค่ import ก็พอ
 */

import bcrypt from 'bcryptjs';
import { openDb } from './test-login.mjs';

const PASSWORD = 'CheckSuite2569!';

export const TEST_OWNER = { email: 'check-owner@example.com', password: PASSWORD };
export const TEST_STAFF = { email: 'check-staff@example.com', password: PASSWORD };

/**
 * สร้างบัญชีถ้ายังไม่มี และตั้งรหัสให้ตรงกับที่สคริปต์ใช้เสมอ
 *
 * ใช้ upsert แทนลบ-แล้วสร้างใหม่ เพราะบางสคริปต์ผูกข้อมูล (ใบลา ใบเบิก) ไว้กับ
 * ผู้ใช้เหล่านี้ การลบทิ้งทุกรอบจะทำให้แถวเหล่านั้นหายตามไปด้วย
 */
export async function ensureTestAccounts() {
  const db = openDb();
  await db.connect();
  try {
    // บริษัทเดียวกับที่ข้อมูลตัวอย่างของสคริปต์อยู่ — ถ้าไม่มีก็ใช้บริษัทแรกที่เปิดใช้งาน
    const { rows: companies } = await db.query(
      `SELECT id FROM companies WHERE code = 'RUSTY' OR "isActive" ORDER BY (code = 'RUSTY') DESC, code LIMIT 1`
    );
    if (!companies[0]) throw new Error('ไม่พบบริษัทสำหรับสร้างบัญชีทดสอบ');
    const companyId = companies[0].id;
    const hash = await bcrypt.hash(PASSWORD, 10);

    for (const [account, role, name] of [
      [TEST_OWNER, 'owner', 'บัญชีตรวจระบบ (เจ้าของ)'],
      [TEST_STAFF, 'employee', 'บัญชีตรวจระบบ (พนักงาน)'],
    ]) {
      await db.query(
        `INSERT INTO users (id, "companyId", email, "fullName", role, status, "passwordHash", "createdAt", "updatedAt")
         VALUES (gen_random_uuid(), $1, $2, $3, $4, 'active', $5, now(), now())
         ON CONFLICT (email) DO UPDATE
           SET "passwordHash" = EXCLUDED."passwordHash",
               status = 'active',
               role = EXCLUDED.role,
               "updatedAt" = now()`,
        [companyId, account.email, name, role, hash]
      );
    }

    /**
     * ข้อมูลพนักงานที่ผูกกับบัญชีพนักงานทดสอบ
     *
     * หลายสคริปต์เริ่มด้วยการหา "ผู้ใช้ที่มีข้อมูลพนักงานผูกอยู่" เพื่อทดสอบการลา
     * เบิกจ่าย ลงเวลา และเงินเดือน — ถ้าไม่มีสักคน สคริปต์จะพังตั้งแต่บรรทัดแรก
     * ด้วย error ที่อ่านไม่ออกว่าเกิดจากข้อมูลไม่มี ไม่ใช่ฟีเจอร์พัง
     */
    const { rows: [staff] } = await db.query(`SELECT id FROM users WHERE email = $1`, [TEST_STAFF.email]);

    /**
     * หาแถวเดิมจากรหัสพนักงานด้วย ไม่ใช่แค่ userId
     *
     * รหัส TEST-001 ยูนีกต่อบริษัท และแถวที่ถูกลบแบบกู้คืนได้ก็ยังกินรหัสนั้นอยู่ —
     * ถ้ามองแค่ userId แล้วสั่ง INSERT ... ON CONFLICT DO NOTHING การสร้างจะถูกปฏิเสธ
     * เงียบ ๆ บัญชีทดสอบเลยไม่มีข้อมูลพนักงานผูกอยู่ และชุดตรวจเรื่องลงเวลา–เงินเดือน
     * ล้มทั้งชุดโดย error ไม่ได้บอกเลยว่าเกิดจากตรงนี้ จึงกู้แถวเดิมกลับมาใช้แทน
     */
    const { rows: existing } = await db.query(
      `SELECT id FROM employees WHERE "userId" = $1 OR ("companyId" = $2 AND "employeeCode" = 'TEST-001') LIMIT 1`,
      [staff.id, companyId]
    );
    if (existing.length === 0) {
      await db.query(
        `INSERT INTO employees
           (id, "companyId", "userId", "employeeCode", "firstName", "lastName", nickname,
            position, "employmentType", "hireDate", "baseSalary", "isActive", "createdAt", "updatedAt")
         VALUES (gen_random_uuid(), $1, $2, 'TEST-001', 'พนักงาน', 'ทดสอบระบบ', 'เทส',
                 'เจ้าหน้าที่ทดสอบ', 'fulltime', now(), 20000, false, now(), now())
         ON CONFLICT DO NOTHING`,
        [companyId, staff.id]
      );
    } else {
      /**
       * ปิด isActive ไว้เสมอ — หน้ารายชื่อพนักงานกรอง isActive: true พนักงานทดสอบ
       * จึงไม่ไปปนกับพนักงานจริง ส่วนชุดตรวจที่ต้องให้เข้ารอบเงินเดือนจะเปิดเองชั่วคราว
       * แล้วปิดคืนตอนจบ (scripts/check-attendance-payroll.mjs)
       *
       * เงินเดือนต้องไม่เป็นศูนย์ ไม่งั้นสลิปที่คำนวณออกมาจะเป็น 0 ทั้งใบ
       * แล้วการตรวจว่า "การลงเวลาไม่ไปหักเงิน" จะผ่านโดยไม่ได้พิสูจน์อะไรเลย
       */
      await db.query(
        `UPDATE employees
            SET "userId" = $2,
                "deletedAt" = NULL,
                "isActive" = false,
                "baseSalary" = CASE WHEN COALESCE("baseSalary", 0) = 0 THEN 20000 ELSE "baseSalary" END,
                "updatedAt" = now()
          WHERE id = $1`,
        [existing[0].id, staff.id]
      );
    }
  } finally {
    await db.end();
  }
}

// สร้างทันทีที่ถูก import — สคริปต์ที่ import ไฟล์นี้จึงล็อกอินได้เลยโดยไม่ต้องเรียกเอง
await ensureTestAccounts();
