/**
 * ตั้งค่าตารางอ้างอิงของหม้อโปรด — สถานะออเดอร์และกติกาการเปลี่ยนสถานะ
 *
 *   node scripts/seed-catering.mjs [--company RUSTY] [--demo]
 *
 * ต้องรันก่อนใช้งานโมดูลหม้อโปรด เพราะออเดอร์ต้องอ้างสถานะที่มีอยู่จริงในตาราง
 * — ระบบเดิมเก็บสถานะเป็นข้อมูล ไม่ใช่ enum ในโค้ด เพื่อให้เพิ่มสถานะได้โดยไม่ต้อง migrate
 *
 * `--demo` เพิ่มข้อมูลตัวอย่างให้ทดลองใช้ (หมวดวัตถุดิบ วัตถุดิบ เมนู ลูกค้า)
 * ไม่ใส่ก็ได้ตารางอ้างอิงอย่างเดียว ซึ่งเป็นสิ่งที่ต้องมีก่อนนำเข้าข้อมูลจริง
 *
 * รันซ้ำได้ — ใช้ upsert ทุกจุด
 */

import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { ORDER_STATUSES, ORDER_TRANSITIONS } from '../lib/catering-workflow.js';

const url = new URL(process.env.DATABASE_URL);
url.searchParams.delete('sslmode');

const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: url.toString(),
    ssl: { rejectUnauthorized: false },
  }),
});

const companyCode = process.argv.includes('--company')
  ? process.argv[process.argv.indexOf('--company') + 1]
  : 'RUSTY';
const withDemo = process.argv.includes('--demo');

const company = await prisma.company.findUnique({ where: { code: companyCode } });
if (!company) {
  console.error(`❌ ไม่พบบริษัทรหัส ${companyCode} — รัน npm run db:seed ก่อน`);
  process.exit(1);
}

console.log(`\n→ ตั้งค่าโมดูลหม้อโปรดให้บริษัท ${company.name}\n`);

// ---------- สถานะออเดอร์ ----------
const statusIds = new Map();
for (const s of ORDER_STATUSES) {
  const row = await prisma.ctrOrderStatus.upsert({
    where: { companyId_code: { companyId: company.id, code: s.code } },
    create: {
      companyId: company.id,
      code: s.code,
      nameTh: s.nameTh,
      nameEn: s.nameEn,
      colorHex: s.colorHex,
      sortOrder: s.sortOrder,
      isTerminal: s.isTerminal,
      isCancellable: s.isCancellable,
      description: s.description,
    },
    update: {
      nameTh: s.nameTh,
      nameEn: s.nameEn,
      colorHex: s.colorHex,
      sortOrder: s.sortOrder,
      isTerminal: s.isTerminal,
      isCancellable: s.isCancellable,
      description: s.description,
    },
  });
  statusIds.set(s.code, row.id);
}
console.log(`  ✓ สถานะออเดอร์ ${ORDER_STATUSES.length} สถานะ`);

// ---------- การเปลี่ยนสถานะ ----------
let transitions = 0;
for (const t of ORDER_TRANSITIONS) {
  const fromId = statusIds.get(t.from);
  const toId = statusIds.get(t.to);
  if (!fromId || !toId) {
    console.warn(`  ⚠ ข้าม ${t.from} → ${t.to} (ไม่พบสถานะ)`);
    continue;
  }

  await prisma.ctrOrderStatusTransition.upsert({
    where: {
      companyId_fromStatusId_toStatusId: {
        companyId: company.id,
        fromStatusId: fromId,
        toStatusId: toId,
      },
    },
    create: {
      companyId: company.id,
      fromStatusId: fromId,
      toStatusId: toId,
      requiredRoleCodes: t.roles ?? undefined,
      requiresNote: t.note,
      description: t.description,
    },
    update: {
      requiredRoleCodes: t.roles ?? undefined,
      requiresNote: t.note,
      description: t.description,
    },
  });
  transitions += 1;
}
console.log(`  ✓ กติกาการเปลี่ยนสถานะ ${transitions} เส้นทาง`);

// ---------- ข้อมูลตัวอย่าง ----------
if (withDemo) {
  const categories = [
    { code: 'MEAT', name: 'เนื้อสัตว์' },
    { code: 'VEG', name: 'ผัก' },
    { code: 'DRY', name: 'ของแห้ง' },
    { code: 'SSN', name: 'เครื่องปรุง' },
    { code: 'PKG', name: 'บรรจุภัณฑ์' },
  ];

  const catIds = new Map();
  for (const [i, c] of categories.entries()) {
    const row = await prisma.ctrMaterialCategory.upsert({
      where: { companyId_code: { companyId: company.id, code: c.code } },
      create: { companyId: company.id, code: c.code, name: c.name, sortOrder: i * 10 },
      update: { name: c.name },
    });
    catIds.set(c.code, row.id);
  }

  const materials = [
    { sku: 'M-MET-001', name: 'หมูสามชั้น', cat: 'MEAT', unit: 'kg', perishable: true, shelf: 3, reorder: 5 },
    { sku: 'M-MET-002', name: 'ไก่น่อง', cat: 'MEAT', unit: 'kg', perishable: true, shelf: 3, reorder: 5 },
    { sku: 'M-VEG-001', name: 'ผักคะน้า', cat: 'VEG', unit: 'kg', perishable: true, shelf: 2, reorder: 3 },
    { sku: 'M-VEG-002', name: 'หอมใหญ่', cat: 'VEG', unit: 'kg', perishable: true, shelf: 14, reorder: 4 },
    { sku: 'M-DRY-001', name: 'ข้าวหอมมะลิ', cat: 'DRY', unit: 'kg', perishable: false, reorder: 20 },
    { sku: 'M-SSN-001', name: 'น้ำมันหอย', cat: 'SSN', unit: 'l', perishable: false, reorder: 2 },
    { sku: 'M-PKG-001', name: 'กล่องปิ่นโต 4 ชั้น', cat: 'PKG', unit: 'pcs', perishable: false, reorder: 50 },
  ];

  for (const m of materials) {
    await prisma.ctrMaterial.upsert({
      where: { companyId_sku: { companyId: company.id, sku: m.sku } },
      create: {
        companyId: company.id,
        sku: m.sku,
        name: m.name,
        categoryId: catIds.get(m.cat),
        baseUnit: m.unit,
        reorderPoint: m.reorder,
        expiryAlertDays: m.perishable ? 3 : 30,
        defaultShelfLifeDays: m.shelf ?? null,
        isPerishable: m.perishable,
      },
      update: { name: m.name, reorderPoint: m.reorder, isPerishable: m.perishable },
    });
  }
  console.log(`  ✓ ตัวอย่าง: หมวดวัตถุดิบ ${categories.length} · วัตถุดิบ ${materials.length}`);

  const menuCat = await prisma.ctrMenuCategory.upsert({
    where: { companyId_code: { companyId: company.id, code: 'SET' } },
    create: { companyId: company.id, code: 'SET', name: 'ชุดปิ่นโต', sortOrder: 10 },
    update: {},
  });

  const menus = [
    { code: 'MENU-001', name: 'ปิ่นโตชุดเล็ก (3 อย่าง)', price: 120, unit: 'ชุด' },
    { code: 'MENU-002', name: 'ปิ่นโตชุดกลาง (4 อย่าง)', price: 180, unit: 'ชุด' },
    { code: 'MENU-003', name: 'ปิ่นโตชุดใหญ่ (5 อย่าง)', price: 250, unit: 'ชุด' },
  ];
  for (const m of menus) {
    await prisma.ctrMenu.upsert({
      where: { companyId_menuCode: { companyId: company.id, menuCode: m.code } },
      create: {
        companyId: company.id,
        menuCode: m.code,
        name: m.name,
        categoryId: menuCat.id,
        unitPrice: m.price,
        unitLabel: m.unit,
      },
      update: { name: m.name, unitPrice: m.price },
    });
  }

  const customers = [
    { code: 'CUS-00001', name: 'บริษัท รัสตี้ จำกัด', phone: '021234567', type: 'organization' },
    { code: 'CUS-00002', name: 'คุณสมหญิง ใจดี', phone: '0891234567', type: 'individual' },
  ];
  for (const c of customers) {
    await prisma.ctrCustomer.upsert({
      where: { companyId_customerCode: { companyId: company.id, customerCode: c.code } },
      create: {
        companyId: company.id,
        customerCode: c.code,
        customerType: c.type,
        fullName: c.name,
        phone: c.phone,
      },
      update: { fullName: c.name },
    });
  }
  console.log(`  ✓ ตัวอย่าง: เมนู ${menus.length} · ลูกค้า ${customers.length}`);
}

// ---------- สรุป ----------
const counts = await Promise.all([
  prisma.ctrOrderStatus.count({ where: { companyId: company.id } }),
  prisma.ctrOrderStatusTransition.count({ where: { companyId: company.id } }),
  prisma.ctrMaterial.count({ where: { companyId: company.id } }),
  prisma.ctrMenu.count({ where: { companyId: company.id } }),
  prisma.ctrCustomer.count({ where: { companyId: company.id } }),
  prisma.ctrOrder.count({ where: { companyId: company.id } }),
]);

console.log('\nสถานะปัจจุบันของโมดูลหม้อโปรด:');
console.table([
  { รายการ: 'สถานะออเดอร์', จำนวน: counts[0] },
  { รายการ: 'กติกาเปลี่ยนสถานะ', จำนวน: counts[1] },
  { รายการ: 'วัตถุดิบ', จำนวน: counts[2] },
  { รายการ: 'เมนู', จำนวน: counts[3] },
  { รายการ: 'ลูกค้า', จำนวน: counts[4] },
  { รายการ: 'ออเดอร์', จำนวน: counts[5] },
]);

if (counts[5] === 0) {
  console.log('ยังไม่มีออเดอร์ — นำเข้าข้อมูลจริงด้วย npm run import:catering');
  console.log('(ต้องตั้ง CATERING_DATABASE_URL และเปิดสิทธิ์อ่านฐานข้อมูลต้นทางก่อน)\n');
}

await prisma.$disconnect();
