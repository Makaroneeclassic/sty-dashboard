/**
 * Seed ระบบร้าน STY — บริษัทเดียว + บัญชีเจ้าของระบบ
 *
 *   npm run db:seed:sty
 *
 * ต่างจาก scripts/seed.mjs (ข้อมูลตัวอย่างของระบบเดิม) ตรงที่ไม่สร้างข้อมูลปลอมเลย
 * สร้างแค่สิ่งที่ต้องมีก่อนนำเข้าข้อมูลจาก ProMaxx ได้:
 *   1. บริษัท STY แถวเดียว (ข้อมูลหัวเอกสารตาม COMPANY/BRANCH ใน ProMaxx)
 *   2. บัญชีเจ้าของระบบ (owner) สำหรับล็อกอินครั้งแรก
 *
 * รันซ้ำได้: บริษัทที่มีอยู่แล้วจะไม่ถูกทับ (แก้หัวเอกสารในหน้า "ข้อมูลบริษัท + VAT"
 * แล้วรัน seed ใหม่ ค่าที่แก้ไว้ยังอยู่) และบัญชี owner ที่มีอยู่แล้วจะไม่ถูกเปลี่ยนรหัสผ่าน
 *
 * รหัสผ่าน owner: ตั้งด้วย STY_OWNER_PASSWORD ใน .env ถ้าไม่ตั้งจะสุ่มให้และพิมพ์ออกมาครั้งเดียว
 */

import 'dotenv/config';
import { randomBytes } from 'crypto';
import bcrypt from 'bcryptjs';
import { prisma } from '../lib/db.js';

const STY_COMPANY_CODE = 'STY';

const STY_COMPANY = {
  code: STY_COMPANY_CODE,
  name: 'บริษัท เอสทีวาย สมาร์ทเทคปั๊ม จำกัด',
  nameEn: 'STY Smart Tech Pump Co., Ltd.',
  legalName: 'บริษัท เอสทีวาย สมาร์ทเทคปั๊ม จำกัด',
  colorHex: '#0f766e',
  taxId: '0845567001285',
  branchName: 'สำนักงานใหญ่',
  branchCode: '00000',
  addressLine: '126/18 ม.6 ถ.เลี่ยงเมือง',
  subDistrict: 'มะขามเตี้ย',
  district: 'เมืองสุราษฎร์ธานี',
  province: 'สุราษฎร์ธานี',
  postalCode: '84000',
  phone: '082-6162974',
  // ออกใบกำกับภาษี (ORVM) และรับใบกำกับภาษีซื้อ (IRVC/IVVS) อยู่แล้วใน ProMaxx
  vatRegistered: true,
  vatRate: 7,
  // ราคาขายใน ProMaxx เป็นราคารวม VAT (ราคาป้ายหน้าร้าน)
  priceIncludesVat: true,
  // ร้านเปิดทุกวันยกเว้นอาทิตย์ — แก้ได้ในหน้าตั้งค่าบริษัท
  weeklyDaysOff: [0],
  // เลขบิลแบบ ProMaxx (ORNM69110001) — ต่อเลขเดิมได้ตอนตัดระบบ
  docNumberStyle: 'promaxx',
  // ปิดการขายจริงไว้จนถึงวันตัดระบบ (เปิดที่หน้า POS) — ฐานสำหรับฝึกเปิดได้เลย
  posLive: false,
  // ข้อความท้ายบิลตาม BRANCH.COMMENTS ของ ProMaxx
  paymentNote:
    'กรุณาตรวจเช็คสินค้าก่อนออกจากร้าน\nสินค้าผิดรุ่นเปลี่ยน/คืนสินค้าภายใน 3 วัน\nสินค้าสภาพสมบูรณ์/ไม่ตัดต่อดัดแปลง/ไม่ทดลองใช้สินค้า',
};

const OWNER_USERNAME = process.env.STY_OWNER_USERNAME || 'admin';
const OWNER_EMAIL = process.env.STY_OWNER_EMAIL || 'admin@sty.local';

async function main() {
  const existing = await prisma.company.findUnique({ where: { code: STY_COMPANY_CODE } });
  const company =
    existing ??
    (await prisma.company.create({ data: STY_COMPANY }));
  console.log(existing ? `= บริษัท ${company.code} มีอยู่แล้ว (ไม่ทับ)` : `+ สร้างบริษัท ${company.code}`);
  // ฐานที่ seed ไว้ก่อนมีตัวเลือกนี้ — ตั้งรูปแบบเลขบิลให้ (ไม่มีหน้าจอให้ตั้งเอง)
  if (existing && existing.docNumberStyle !== 'promaxx') {
    await prisma.company.update({ where: { id: existing.id }, data: { docNumberStyle: 'promaxx' } });
    console.log('  ตั้งเลขบิลเป็นแบบ ProMaxx');
  }

  // ระบบนี้ใช้บริษัทเดียว — บริษัทอื่นที่ค้างจากระบบเดิมปิดไว้ ไม่ลบ (มีเอกสารผูกอยู่)
  const others = await prisma.company.updateMany({
    where: { code: { not: STY_COMPANY_CODE }, isActive: true },
    data: { isActive: false },
  });
  if (others.count) console.log(`- ปิดบริษัทอื่น ${others.count} แห่ง`);

  const owner = await prisma.user.findFirst({
    where: { OR: [{ email: OWNER_EMAIL }, { username: OWNER_USERNAME }] },
  });
  if (owner) {
    console.log(`= บัญชี owner "${owner.username ?? owner.email}" มีอยู่แล้ว (ไม่เปลี่ยนรหัสผ่าน)`);
  } else {
    const password = process.env.STY_OWNER_PASSWORD || randomBytes(9).toString('base64url');
    await prisma.user.create({
      data: {
        companyId: company.id,
        email: OWNER_EMAIL,
        username: OWNER_USERNAME,
        fullName: 'ผู้ดูแลระบบ STY',
        role: 'owner',
        status: 'active',
        passwordHash: await bcrypt.hash(password, 10),
      },
    });
    console.log(`+ สร้างบัญชี owner — ชื่อผู้ใช้: ${OWNER_USERNAME}`);
    if (!process.env.STY_OWNER_PASSWORD) {
      console.log(`  รหัสผ่านชั่วคราว: ${password}  (เปลี่ยนหลังล็อกอินครั้งแรก)`);
    }
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
