/**
 * Seed — a working office, not an empty shell.
 *
 * Creates two companies, four sign-in accounts across the three roles, the six
 * leave types from §4.2 with balances, a 2026 (พ.ศ. 2569) holiday calendar,
 * and enough leave/video/expense rows that every screen has something to show.
 *
 * Idempotent: re-running updates rather than duplicating, so it is safe to
 * point at a database that already has data.
 *
 *   npm run db:seed
 */

import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { prisma } from '../lib/db.js';
import { computeOvertime } from '../lib/payroll.js';

/**
 * กันไม่ให้ทับข้อมูลจริง
 *
 * สคริปต์นี้เขียนไว้ตอนระบบยังว่าง — ตอนนี้ฐานข้อมูลมีงานจริงของทั้งสองธุรกิจอยู่แล้ว
 * การเผลอรัน (หรือรัน db:reset ที่เรียกต่อจาก --force-reset) จะทับข้อมูลตัวอย่าง
 * ลงไปบนของจริง จึงหยุดไว้ก่อนเสมอถ้าพบว่ามีข้อมูลธุรกิจอยู่
 */
if (!process.argv.includes('--force')) {
  const [orders, trips] = await Promise.all([
    prisma.ctrOrder.count(),
    prisma.vanTrip.count(),
  ]);
  if (orders > 0 || trips > 0) {
    console.error(
      `\nฐานข้อมูลนี้มีข้อมูลธุรกิจจริงอยู่แล้ว (ออเดอร์ ${orders} · ทริป ${trips})\n` +
      'สคริปต์นี้ใส่ข้อมูลตัวอย่างทับลงไป จึงหยุดไว้ก่อน\n' +
      'ถ้าตั้งใจจะทำจริง สั่งใหม่ด้วย --force\n'
    );
    await prisma.$disconnect();
    process.exit(1);
  }
}

const YEAR = 2026; // พ.ศ. 2569
const DEMO_PASSWORD = 'Office@2569';

/// บัญชีเจ้าของระบบตามที่ผู้ใช้ระบุ — ล็อกอินด้วยชื่อผู้ใช้ "admin"
/// รหัสผ่านนี้อ่อนมาก ใช้ได้เฉพาะตอนตั้งระบบ ต้องเปลี่ยนก่อนเปิดใช้งานจริง
const OWNER_USERNAME = 'admin';
const OWNER_PASSWORD = 'admin123';
const OWNER_EMAIL = 'admin@office.local';

const LEAVE_TYPES = [
  { code: 'sick', nameTh: 'ลาป่วย', nameEn: 'Sick leave', defaultQuota: 30, colorHex: '#f97316', deductsBalance: true, isPaid: true, requiresAttachment: true, attachmentAfterDays: 3, sortOrder: 1 },
  { code: 'personal', nameTh: 'ลากิจ', nameEn: 'Personal leave', defaultQuota: 3, colorHex: '#8b5cf6', deductsBalance: true, isPaid: true, requiresAttachment: false, sortOrder: 2 },
  { code: 'annual', nameTh: 'ลาพักร้อน', nameEn: 'Annual leave', defaultQuota: 6, colorHex: '#0ea5e9', deductsBalance: true, isPaid: true, requiresAttachment: false, sortOrder: 3 },
  { code: 'maternity', nameTh: 'ลาคลอด', nameEn: 'Maternity leave', defaultQuota: 120, colorHex: '#ec4899', deductsBalance: true, isPaid: true, requiresAttachment: true, attachmentAfterDays: 1, sortOrder: 4 },
  { code: 'paternity', nameTh: 'ลาช่วยภรรยาคลอด', nameEn: 'Paternity leave', defaultQuota: 15, colorHex: '#14b8a6', deductsBalance: true, isPaid: true, requiresAttachment: false, sortOrder: 5 },
  { code: 'other', nameTh: 'ลาอื่นๆ', nameEn: 'Other', defaultQuota: 0, colorHex: '#64748b', deductsBalance: false, isPaid: false, requiresAttachment: false, sortOrder: 9 },
];

/**
 * วันหยุดราชการปี 2569 — ชุดตั้งต้นสำหรับแก้ไขในหน้า "วันหยุดประจำปี"
 * (วันหยุดตามปฏิทินจันทรคติเปลี่ยนทุกปี ต้องตรวจสอบกับประกาศราชกิจจานุเบกษา)
 */
const HOLIDAYS = [
  ['2026-01-01', 'วันขึ้นปีใหม่', true],
  ['2026-01-02', 'วันหยุดชดเชยปีใหม่', true],
  ['2026-03-03', 'วันมาฆบูชา', true],
  ['2026-04-06', 'วันจักรี', true],
  ['2026-04-13', 'วันสงกรานต์', true],
  ['2026-04-14', 'วันสงกรานต์', true],
  ['2026-04-15', 'วันสงกรานต์', true],
  ['2026-05-01', 'วันแรงงานแห่งชาติ', true],
  ['2026-05-04', 'วันฉัตรมงคล', true],
  ['2026-06-01', 'วันวิสาขบูชา', true],
  ['2026-06-03', 'วันเฉลิมพระชนมพรรษาสมเด็จพระนางเจ้าฯ พระบรมราชินี', true],
  ['2026-07-29', 'วันอาสาฬหบูชา', true],
  ['2026-07-30', 'วันเข้าพรรษา', true],
  ['2026-07-28', 'วันเฉลิมพระชนมพรรษาพระบาทสมเด็จพระเจ้าอยู่หัว', true],
  ['2026-08-12', 'วันแม่แห่งชาติ', true],
  ['2026-08-24', 'วันหยุดพิเศษบริษัท (Company Day)', false],
  ['2026-10-13', 'วันนวมินทรมหาราช', true],
  ['2026-10-23', 'วันปิยมหาราช', true],
  ['2026-12-05', 'วันพ่อแห่งชาติ', true],
  ['2026-12-10', 'วันรัฐธรรมนูญ', true],
  ['2026-12-31', 'วันสิ้นปี', true],
];

const d = (iso) => new Date(`${iso}T00:00:00.000Z`);

async function main() {
  console.log('→ seeding office_2 …');
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);

  // ---- Companies ----------------------------------------------------------
  // RUSTY  = จดทะเบียน VAT  -> ออกใบกำกับภาษีได้
  // RR3000 = ไม่จด VAT      -> ออกได้แค่ใบเสร็จรับเงิน
  // ตั้งไว้ต่างกันเพื่อให้เห็นว่าสวิตช์ VAT ต่อบริษัททำงานจริง
  const rusty = await upsertCompany({
    code: 'RUSTY',
    name: 'บริษัท รัสตี้ กรุ๊ป จำกัด',
    nameEn: 'Rusty Group Co., Ltd.',
    legalName: 'บริษัท รัสตี้ กรุ๊ป จำกัด',
    colorHex: '#1d4ed8',
    taxId: '0105566000001',
    branchName: 'สำนักงานใหญ่',
    branchCode: '00000',
    addressLine: '199/12 อาคารรัสตี้ ชั้น 8 ซอยทองหล่อ 10 ถนนสุขุมวิท',
    subDistrict: 'คลองตันเหนือ',
    district: 'วัฒนา',
    province: 'กรุงเทพมหานคร',
    postalCode: '10110',
    phone: '02-000-1234',
    email: 'account@rustybkk.com',
    website: 'https://rustybkk.com',
    authorizedSigner: 'ธนกฤต วงศ์อนันต์',
    signerPosition: 'กรรมการผู้จัดการ',
    vatRegistered: true,
    vatRate: 7,
    priceIncludesVat: false,
    withholdingRate: 3,
    bankName: 'ธนาคารกสิกรไทย',
    bankAccountName: 'บริษัท รัสตี้ กรุ๊ป จำกัด',
    bankAccountNo: '123-4-56789-0',
    quotationTerms:
      '1. ราคานี้ยืนราคา 30 วันนับจากวันที่ออกเอกสาร\n2. ชำระมัดจำ 50% ก่อนเริ่มงาน ส่วนที่เหลือชำระเมื่อส่งมอบงาน\n3. ราคานี้ยังไม่รวมค่าเดินทางนอกเขตกรุงเทพฯ และปริมณฑล',
    paymentNote: 'โอนเข้าบัญชีตามรายละเอียดด้านล่าง และส่งหลักฐานการโอนกลับมาที่ account@rustybkk.com',
  });

  const rr3000 = await upsertCompany({
    code: 'RR3000',
    name: 'บริษัท อาร์อาร์ 3000 จำกัด',
    nameEn: 'RR3000 Co., Ltd.',
    legalName: 'บริษัท อาร์อาร์ 3000 จำกัด',
    colorHex: '#0891b2',
    taxId: '0105566000002',
    branchName: 'สำนักงานใหญ่',
    branchCode: '00000',
    addressLine: '88/9 ถนนพระราม 9',
    subDistrict: 'ห้วยขวาง',
    district: 'ห้วยขวาง',
    province: 'กรุงเทพมหานคร',
    postalCode: '10310',
    phone: '02-000-5678',
    email: 'office@rr3000.com',
    authorizedSigner: 'มาลี ศรีสุข',
    signerPosition: 'ผู้จัดการสำนักงาน',
    vatRegistered: false, // ยังไม่จด VAT — ออกได้แค่ใบเสร็จรับเงิน
    vatRate: 0,
  });

  // ---- Departments --------------------------------------------------------
  const deptDefs = [
    { name: 'บริหาร', code: 'MGMT', isVideoTeam: false },
    { name: 'ฝ่ายบุคคล', code: 'HR', isVideoTeam: false },
    { name: 'การเงินและบัญชี', code: 'FIN', isVideoTeam: false },
    { name: 'ฝ่ายตัดต่อ', code: 'VIDEO', isVideoTeam: true },
    { name: 'ปฏิบัติการ', code: 'OPS', isVideoTeam: false },
  ];
  const depts = {};
  for (const company of [rusty, rr3000]) {
    depts[company.code] = {};
    for (const def of deptDefs) {
      const row = await prisma.department.upsert({
        where: { companyId_name: { companyId: company.id, name: def.name } },
        update: { code: def.code, isVideoTeam: def.isVideoTeam },
        create: { companyId: company.id, ...def },
      });
      depts[company.code][def.code] = row;
    }
  }

  // ---- Leave types --------------------------------------------------------
  const leaveTypes = {};
  for (const company of [rusty, rr3000]) {
    leaveTypes[company.code] = {};
    for (const t of LEAVE_TYPES) {
      const row = await prisma.leaveType.upsert({
        where: { companyId_code: { companyId: company.id, code: t.code } },
        update: { ...t },
        create: { companyId: company.id, ...t },
      });
      leaveTypes[company.code][t.code] = row;
    }
  }

  // ---- Holidays -----------------------------------------------------------
  for (const company of [rusty, rr3000]) {
    for (const [iso, title, isPublic] of HOLIDAYS) {
      const exists = await prisma.companyHoliday.findFirst({
        where: { companyId: company.id, holidayDate: d(iso), title },
      });
      if (!exists) {
        await prisma.companyHoliday.create({
          data: { companyId: company.id, title, holidayDate: d(iso), year: YEAR, isPublic },
        });
      }
    }
  }

  // ---- Users + employees --------------------------------------------------
  const people = [
    { email: 'boss@rustybkk.com', fullName: 'ธนกฤต วงศ์อนันต์', nickname: 'บอส', role: 'management', dept: 'MGMT', position: 'กรรมการผู้จัดการ', code: 'EMP-001', salary: 150000, company: rusty },
    { email: 'hr@rustybkk.com', fullName: 'ปิยะนุช สุขสวัสดิ์', nickname: 'นุช', role: 'admin', dept: 'HR', position: 'ผู้จัดการฝ่ายบุคคล', code: 'EMP-002', salary: 55000, company: rusty },
    { email: 'editor@rustybkk.com', fullName: 'กิตติพงษ์ ใจดี', nickname: 'ก้อง', role: 'employee', dept: 'VIDEO', position: 'Video Editor', code: 'EMP-003', salary: 32000, company: rusty },
    { email: 'staff@rustybkk.com', fullName: 'สุดารัตน์ พรมมา', nickname: 'ดา', role: 'employee', dept: 'FIN', position: 'เจ้าหน้าที่บัญชี', code: 'EMP-004', salary: 28000, company: rusty },
    { email: 'ops@rustybkk.com', fullName: 'วีระชัย ทองมา', nickname: 'ชัย', role: 'employee', dept: 'OPS', position: 'เจ้าหน้าที่ปฏิบัติการ', code: 'EMP-005', salary: 26000, company: rusty },
    { email: 'admin@rr3000.com', fullName: 'มาลี ศรีสุข', nickname: 'มาลี', role: 'admin', dept: 'HR', position: 'ผู้จัดการสำนักงาน', code: 'RR-001', salary: 48000, company: rr3000 },
  ];

  const employees = {};
  for (const p of people) {
    const user = await prisma.user.upsert({
      where: { email: p.email },
      update: { fullName: p.fullName, role: p.role, status: 'active', passwordHash, companyId: p.company.id },
      create: {
        companyId: p.company.id,
        email: p.email,
        fullName: p.fullName,
        role: p.role,
        status: 'active',
        passwordHash,
      },
    });

    const employee = await prisma.employee.upsert({
      where: { companyId_employeeCode: { companyId: p.company.id, employeeCode: p.code } },
      update: {
        userId: user.id,
        departmentId: depts[p.company.code][p.dept].id,
        firstName: p.fullName.split(' ')[0],
        lastName: p.fullName.split(' ').slice(1).join(' '),
        nickname: p.nickname,
        position: p.position,
        baseSalary: p.salary,
      },
      create: {
        companyId: p.company.id,
        userId: user.id,
        departmentId: depts[p.company.code][p.dept].id,
        employeeCode: p.code,
        firstName: p.fullName.split(' ')[0],
        lastName: p.fullName.split(' ').slice(1).join(' '),
        nickname: p.nickname,
        position: p.position,
        employmentType: 'fulltime',
        hireDate: d('2024-03-01'),
        baseSalary: p.salary,
      },
    });
    employees[p.email] = { employee, user, company: p.company };

    // Balances for every deducting leave type
    for (const t of LEAVE_TYPES.filter((x) => x.defaultQuota > 0 && x.code !== 'maternity' && x.code !== 'paternity')) {
      const type = leaveTypes[p.company.code][t.code];
      await prisma.leaveBalance.upsert({
        where: {
          employeeId_leaveTypeId_year: { employeeId: employee.id, leaveTypeId: type.id, year: YEAR },
        },
        update: {},
        create: {
          companyId: p.company.id,
          employeeId: employee.id,
          leaveTypeId: type.id,
          year: YEAR,
          totalQuota: t.defaultQuota,
          used: 0,
          remaining: t.defaultQuota,
        },
      });
    }
  }

  // ---- บัญชีเจ้าของระบบ (owner) -------------------------------------------
  // ล็อกอินด้วยชื่อผู้ใช้ "admin" หรืออีเมลก็ได้ — ดูตรรกะที่ app/api/auth/login
  const ownerHash = await bcrypt.hash(OWNER_PASSWORD, 10);
  const owner = await prisma.user.upsert({
    where: { email: OWNER_EMAIL },
    update: {
      username: OWNER_USERNAME,
      role: 'owner',
      status: 'active',
      passwordHash: ownerHash,
      fullName: 'ผู้ดูแลระบบ (Owner)',
    },
    create: {
      companyId: rusty.id,
      email: OWNER_EMAIL,
      username: OWNER_USERNAME,
      fullName: 'ผู้ดูแลระบบ (Owner)',
      role: 'owner',
      status: 'active',
      passwordHash: ownerHash,
    },
  });

  // ---- สายธุรกิจ (business lines) ------------------------------------------
  // จุดต่อขยายสำหรับธุรกิจใหม่ — เพิ่มแถวที่นี่แล้วปฏิทิน/แดชบอร์ดเห็นทันที
  const BUSINESS_LINES = [
    {
      slug: 'catering',
      name: 'หม้อโปรด (ขายอาหารปิ่นโตออนไลน์)',
      kind: 'catering',
      // ข้อมูลย้ายเข้ามาอยู่ใน cloud db แล้ว (scripts/import-catering.mjs)
      integration: 'internal',
      adapter: 'catering',
      icon: 'UtensilsCrossed',
      colorHex: '#ea580c',
      sortOrder: 1,
      config: { href: '/catering', importScript: 'npm run import:catering' },
    },
    {
      slug: 'van',
      name: 'thenext vip (รถตู้ให้เช่าพร้อมคนขับ)',
      kind: 'rental',
      integration: 'internal',
      adapter: 'van',
      icon: 'BusFront',
      colorHex: '#0e7490',
      sortOrder: 2,
      config: { href: '/van', importScript: 'npm run import:van' },
    },
    {
      slug: 'venue',
      name: 'ให้เช่าสถานที่ (Private Party & กองถ่าย)',
      kind: 'venue',
      integration: 'internal',
      adapter: 'venue',
      icon: 'Building2',
      colorHex: '#7c3aed',
      sortOrder: 3,
      config: { href: '/venue' },
    },
    {
      slug: 'agency',
      name: 'เอเจนซี่บริการการตลาด',
      kind: 'service',
      integration: 'internal',
      adapter: null, // ใช้ตาราง business_jobs — ตัวอย่างธุรกิจที่เพิ่มโดยไม่ต้องเขียนโค้ด
      icon: 'Megaphone',
      colorHex: '#db2777',
      sortOrder: 4,
      config: { href: '/projects' },
    },
  ];

  const lines = {};
  for (const b of BUSINESS_LINES) {
    lines[b.slug] = await prisma.businessLine.upsert({
      where: { companyId_slug: { companyId: rusty.id, slug: b.slug } },
      update: { ...b, config: b.config },
      create: { companyId: rusty.id, ...b, config: b.config },
    });
  }

  // ตัวอย่างงานของสายธุรกิจที่เก็บในระบบนี้เอง (ไม่ต้องมีตารางเฉพาะ)
  const agencyJobs = [
    ['ถ่ายทำคอนเทนต์ ครัวคุณย่า', 'ร้านอาหารครัวคุณย่า', '2026-08-26T02:00:00Z', '2026-08-26T10:00:00Z', 45000],
    ['ส่งมอบแคมเปญ Q3', 'บริษัท ครีเอทีฟมีเดีย จำกัด', '2026-09-02T03:00:00Z', '2026-09-02T09:00:00Z', 120000],
  ];
  for (const [title, customer, start, end, amount] of agencyJobs) {
    const exists = await prisma.businessJob.findFirst({
      where: { businessLineId: lines.agency.id, title },
    });
    if (!exists) {
      await prisma.businessJob.create({
        data: {
          companyId: rusty.id,
          businessLineId: lines.agency.id,
          title,
          customerName: customer,
          startAt: new Date(start),
          endAt: new Date(end),
          status: 'confirmed',
          amount,
          createdById: owner.id,
        },
      });
    }
  }

  // ---- Leave requests -----------------------------------------------------
  const editor = employees['editor@rustybkk.com'];
  const staff = employees['staff@rustybkk.com'];
  const ops = employees['ops@rustybkk.com'];
  const hr = employees['hr@rustybkk.com'];

  await seedLeave({
    employee: editor.employee,
    type: leaveTypes.RUSTY.annual,
    start: '2026-08-20',
    end: '2026-08-21',
    days: 2,
    status: 'pending',
    reason: 'พาครอบครัวไปต่างจังหวัด',
    createdBy: editor.user,
  });
  await seedLeave({
    employee: staff.employee,
    type: leaveTypes.RUSTY.sick,
    start: '2026-08-11',
    end: '2026-08-11',
    days: 1,
    status: 'approved',
    reason: 'เป็นไข้หวัด',
    createdBy: staff.user,
    approvedBy: hr.user,
  });
  await seedLeave({
    employee: ops.employee,
    type: leaveTypes.RUSTY.personal,
    start: '2026-08-25',
    end: '2026-08-25',
    days: 1,
    status: 'pending',
    reason: 'ไปทำธุระที่อำเภอ',
    createdBy: ops.user,
  });
  await seedLeave({
    employee: editor.employee,
    type: leaveTypes.RUSTY.sick,
    start: '2026-07-06',
    end: '2026-07-07',
    days: 2,
    status: 'approved',
    reason: 'ปวดหลังจากอุบัติเหตุเล็กน้อย',
    createdBy: hr.user,
    approvedBy: hr.user,
    manual: true,
  });

  // ---- Calendar events ----------------------------------------------------
  const eventDefs = [
    ['ประชุมประจำเดือน สิงหาคม', '2026-08-19T09:00:00Z', '2026-08-19T11:00:00Z', 'meeting', '#7c3aed'],
    ['ส่งงานตัดต่อ แคมเปญร้านอาหาร', '2026-08-27T00:00:00Z', '2026-08-27T23:59:00Z', 'deadline', '#dc2626'],
    ['ถ่ายทำคอนเทนต์ที่สตูดิโอ', '2026-08-14T08:00:00Z', '2026-08-14T18:00:00Z', 'production', '#0891b2'],
  ];
  for (const [title, start, end, category, colorHex] of eventDefs) {
    const exists = await prisma.calendarEvent.findFirst({ where: { companyId: rusty.id, title } });
    if (!exists) {
      await prisma.calendarEvent.create({
        data: {
          companyId: rusty.id,
          title,
          startAt: new Date(start),
          endAt: new Date(end),
          category,
          colorHex,
          createdById: hr.user.id,
        },
      });
    }
  }

  // ---- Marketing project + videos + performances --------------------------
  const project = await prisma.marketingProject.upsert({
    where: { companyId_code: { companyId: rusty.id, code: 'PRJ-2026-01' } },
    update: {},
    create: {
      companyId: rusty.id,
      code: 'PRJ-2026-01',
      name: 'แคมเปญเปิดตัวเมนูใหม่',
      clientName: 'ร้านอาหารครัวคุณย่า',
      serviceType: 'content',
      budget: 180000,
      startDate: d('2026-07-01'),
      dueDate: d('2026-09-30'),
      status: 'active',
    },
  });

  const videoDefs = [
    {
      title: 'รีวิวเมนูใหม่ 15 วิ (แนวตั้ง)',
      duration: 15,
      resolution: '1080x1920',
      size: 24_500_000,
      perfs: [
        { platform: 'tiktok', views: 184_320, likes: 12_400, comments: 320, shares: 1_180, score: 9 },
        { platform: 'instagram', views: 42_100, likes: 3_100, comments: 88, shares: 210, score: 7.5 },
      ],
    },
    {
      title: 'เบื้องหลังการถ่ายทำ ครัวคุณย่า',
      duration: 96,
      resolution: '3840x2160',
      size: 512_000_000,
      perfs: [
        { platform: 'facebook', views: 61_400, likes: 2_050, comments: 143, shares: 388, score: 8 },
        { platform: 'youtube', views: 15_800, likes: 620, comments: 45, shares: 60, score: 7 },
      ],
    },
    {
      title: 'คลิปโปรโมทรถตู้พร้อมคนขับ',
      duration: 32,
      resolution: '1080x1920',
      size: 48_000_000,
      perfs: [{ platform: 'tiktok', views: 22_900, likes: 890, comments: 41, shares: 95, score: 6.5 }],
    },
  ];

  for (const v of videoDefs) {
    let video = await prisma.video.findFirst({ where: { companyId: rusty.id, title: v.title } });
    if (!video) {
      video = await prisma.video.create({
        data: {
          companyId: rusty.id,
          title: v.title,
          description: 'ไฟล์ตัวอย่างจากการ seed — ยังไม่มีไฟล์จริงบน R2',
          editorId: editor.employee.id,
          projectId: project.id,
          durationSeconds: v.duration,
          resolution: v.resolution,
          fileSize: BigInt(v.size),
          storageKey: `company/${rusty.id}/videos/seed-${v.duration}.mp4`,
          status: 'ready',
        },
      });
    }
    for (const p of v.perfs) {
      const exists = await prisma.videoPerformance.findFirst({
        where: { videoId: video.id, platform: p.platform },
      });
      if (!exists) {
        await prisma.videoPerformance.create({
          data: {
            videoId: video.id,
            platform: p.platform,
            postUrl: `https://example.com/${p.platform}/seed-${video.id.slice(0, 8)}`,
            postedAt: new Date('2026-08-05T10:00:00Z'),
            views: BigInt(p.views),
            likes: p.likes,
            comments: p.comments,
            shares: p.shares,
            score: p.score,
            scoredById: hr.user.id,
            scoredAt: new Date('2026-08-08T10:00:00Z'),
          },
        });
      }
    }
  }

  // ---- Expense claims -----------------------------------------------------
  const expenses = [
    { claimNo: 'EXP-2026-0001', employee: editor.employee, category: 'equipment', title: 'ซื้อการ์ดหน่วยความจำ SD 128GB', amount: 2890, status: 'pending', date: '2026-08-14' },
    { claimNo: 'EXP-2026-0002', employee: ops.employee, category: 'fuel', title: 'ค่าน้ำมันเดินทางไปสถานที่ถ่ายทำ', amount: 1450, status: 'approved', date: '2026-08-10' },
    { claimNo: 'EXP-2026-0003', employee: staff.employee, category: 'meal', title: 'ค่าอาหารทีมงานวันถ่ายทำ', amount: 3200, status: 'pending', date: '2026-08-15' },
  ];
  for (const e of expenses) {
    await prisma.expenseClaim.upsert({
      where: { companyId_claimNo: { companyId: rusty.id, claimNo: e.claimNo } },
      update: {},
      create: {
        companyId: rusty.id,
        employeeId: e.employee.id,
        claimNo: e.claimNo,
        category: e.category,
        title: e.title,
        amount: e.amount,
        claimDate: d(e.date),
        status: e.status,
        ...(e.status === 'approved'
          ? { approvedById: hr.user.id, approvedAt: new Date('2026-08-12T03:00:00Z') }
          : {}),
      },
    });
  }

  // ---- Venue + booking ----------------------------------------------------
  let venue = await prisma.venue.findFirst({ where: { companyId: rusty.id, name: 'The Loft Studio ทองหล่อ' } });
  if (!venue) {
    venue = await prisma.venue.create({
      data: {
        companyId: rusty.id,
        name: 'The Loft Studio ทองหล่อ',
        description: 'สตูดิโอโล่ง 180 ตร.ม. เพดานสูง เหมาะกับกองถ่ายและ Private Party',
        capacity: 80,
        hourlyRate: 3500,
        dailyRate: 22000,
        address: 'ซอยทองหล่อ 10 กรุงเทพฯ',
      },
    });
  }
  const bookingExists = await prisma.venueBooking.findFirst({
    where: { venueId: venue.id, customerName: 'บริษัท ครีเอทีฟมีเดีย จำกัด' },
  });
  if (!bookingExists) {
    await prisma.venueBooking.create({
      data: {
        companyId: rusty.id,
        venueId: venue.id,
        customerName: 'บริษัท ครีเอทีฟมีเดีย จำกัด',
        customerPhone: '081-234-5678',
        bookingType: 'filming',
        startAt: new Date('2026-08-28T01:00:00Z'),
        endAt: new Date('2026-08-28T12:00:00Z'),
        guestCount: 25,
        quotedAmount: 22000,
        depositAmount: 11000,
        status: 'confirmed',
      },
    });
  }

  // ---- Inventory ----------------------------------------------------------
  const items = [
    { sku: 'CAM-001', name: 'กล้อง Sony A7 IV', unit: 'ตัว', quantity: 3, reorderPoint: 1, unitCost: 89000, category: 'อุปกรณ์ถ่ายทำ' },
    { sku: 'LEN-002', name: 'เลนส์ 24-70mm f/2.8', unit: 'ตัว', quantity: 2, reorderPoint: 1, unitCost: 68000, category: 'อุปกรณ์ถ่ายทำ' },
    { sku: 'SD-128', name: 'SD Card 128GB V90', unit: 'ใบ', quantity: 4, reorderPoint: 6, unitCost: 2890, category: 'สื่อบันทึก' },
    { sku: 'LIGHT-01', name: 'ไฟ LED Panel 60W', unit: 'ชุด', quantity: 6, reorderPoint: 2, unitCost: 4500, category: 'อุปกรณ์ไฟ' },
  ];
  for (const it of items) {
    await prisma.inventoryItem.upsert({
      where: { companyId_sku: { companyId: rusty.id, sku: it.sku } },
      update: {},
      create: { companyId: rusty.id, ...it },
    });
  }

  // ---- LINE groups + notification bindings --------------------------------
  const groups = [
    { name: 'กลุ่ม HR', lineGroupId: 'CxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxHR', events: ['leave_requested', 'leave_approved', 'document_expiring'] },
    { name: 'กลุ่มการเงิน', lineGroupId: 'CxxxxxxxxxxxxxxxxxxxxxxxxxxxxFIN', events: ['expense_created'] },
    { name: 'กลุ่มฝ่ายตัดต่อ', lineGroupId: 'CxxxxxxxxxxxxxxxxxxxxxxxxxxxxVID', events: ['video_uploaded', 'video_performance'] },
    { name: 'กลุ่มรวมบริษัท', lineGroupId: 'CxxxxxxxxxxxxxxxxxxxxxxxxxxxxALL', events: ['holiday_upcoming', 'venue_booked'] },
  ];
  for (const g of groups) {
    const group = await prisma.lineGroup.upsert({
      where: { companyId_lineGroupId: { companyId: rusty.id, lineGroupId: g.lineGroupId } },
      update: { name: g.name },
      create: { companyId: rusty.id, name: g.name, lineGroupId: g.lineGroupId },
    });
    for (const eventType of g.events) {
      await prisma.notificationSetting.upsert({
        where: {
          companyId_eventType_lineGroupId: {
            companyId: rusty.id,
            eventType,
            lineGroupId: group.id,
          },
        },
        update: {},
        create: { companyId: rusty.id, eventType, lineGroupId: group.id, isEnabled: true },
      });
    }
  }

  // ---- ค่าล่วงเวลา (OT) ----------------------------------------------------
  // ตั้งใจใส่ทั้งใบที่อยู่ในรอบปกติ และใบที่เลยวันตัดรอบ (26+) เพื่อให้เห็น preroll
  const OT_SAMPLES = [
    {
      employee: editor.employee,
      workDate: '2026-08-12',
      startTime: '18:00',
      endTime: '21:00',
      kind: 'workday_ot',
      reason: 'เร่งตัดต่อคลิปแคมเปญเปิดตัวเมนูใหม่ ส่งลูกค้าเช้าวันรุ่งขึ้น',
      status: 'approved',
    },
    {
      employee: ops.employee,
      workDate: '2026-08-16',
      startTime: '09:00',
      endTime: '17:00',
      breakMinutes: 60,
      kind: 'holiday_work',
      reason: 'คุมงานถ่ายทำที่สตูดิโอในวันเสาร์',
      status: 'pending',
    },
    {
      employee: editor.employee,
      workDate: '2026-08-27', // เลยวันตัดรอบ 25 -> ยกไปรอบ ก.ย.
      startTime: '19:00',
      endTime: '23:30',
      kind: 'workday_ot',
      reason: 'แก้ไขงานตามคอมเมนต์ลูกค้ารอบสุดท้ายก่อนส่งมอบ',
      status: 'pending',
    },
  ];

  for (const ot of OT_SAMPLES) {
    const exists = await prisma.overtimeRequest.findFirst({
      where: { employeeId: ot.employee.id, workDate: d(ot.workDate), startTime: ot.startTime },
    });
    if (exists) continue;

    const computed = computeOvertime({
      workDate: ot.workDate,
      startTime: ot.startTime,
      endTime: ot.endTime,
      breakMinutes: ot.breakMinutes ?? 0,
      kind: ot.kind,
      baseSalary: ot.employee.baseSalary,
      company: rusty,
    });

    await prisma.overtimeRequest.create({
      data: {
        companyId: rusty.id,
        employeeId: ot.employee.id,
        workDate: d(ot.workDate),
        startTime: ot.startTime,
        endTime: ot.endTime,
        breakMinutes: ot.breakMinutes ?? 0,
        hours: computed.hours,
        kind: ot.kind,
        multiplier: computed.multiplier,
        hourlyRate: computed.hourlyRate,
        amount: computed.amount,
        payrollPeriod: computed.period,
        isPreroll: computed.isPreroll,
        reason: ot.reason,
        status: ot.status,
        createdById: ot.employee.userId,
        ...(ot.status === 'approved'
          ? { approvedById: hr.user.id, approvedAt: new Date('2026-08-13T02:00:00Z') }
          : {}),
      },
    });
  }

  // ---- ใบขอซื้อ (PR) -------------------------------------------------------
  const PR_SAMPLES = [
    {
      prNumber: 'PR-2569-0001',
      requester: editor.employee,
      dept: 'VIDEO',
      title: 'ซื้อ SSD ภายนอก 2TB สำหรับเก็บฟุตเทจ',
      justification:
        'พื้นที่เก็บฟุตเทจปัจจุบันเหลือไม่ถึง 10% ทำให้ต้องลบงานเก่าออกก่อนเวลาอันควร ขอซื้อเพิ่มเพื่อเก็บงานย้อนหลังอย่างน้อย 12 เดือนตามที่ลูกค้าขอ',
      priority: 'urgent',
      status: 'pending',
      items: [{ name: 'SSD ภายนอก 2TB (NVMe, USB 3.2)', quantity: 2, unitLabel: 'ตัว', unitPrice: 5900 }],
    },
    {
      prNumber: 'PR-2569-0002',
      requester: ops.employee,
      dept: 'OPS',
      title: 'ซื้อไฟ LED Panel เพิ่ม 2 ชุด',
      justification: 'งานถ่ายทำนอกสถานที่ชนกันสองงานในสัปดาห์เดียว อุปกรณ์ไฟที่มีไม่พอแบ่งสองทีม',
      priority: 'normal',
      status: 'approved',
      items: [{ name: 'ไฟ LED Panel 60W พร้อมขาตั้ง', quantity: 2, unitLabel: 'ชุด', unitPrice: 4500 }],
    },
  ];

  for (const pr of PR_SAMPLES) {
    const exists = await prisma.purchaseRequest.findFirst({
      where: { companyId: rusty.id, prNumber: pr.prNumber },
    });
    if (exists) continue;

    const subtotal = pr.items.reduce((s, i) => s + i.quantity * i.unitPrice, 0);
    const vatAmount = rusty.vatRegistered ? Math.round(subtotal * 0.07 * 100) / 100 : 0;

    const created = await prisma.purchaseRequest.create({
      data: {
        companyId: rusty.id,
        prNumber: pr.prNumber,
        requesterId: pr.requester.id,
        departmentId: depts.RUSTY[pr.dept].id,
        title: pr.title,
        justification: pr.justification,
        priority: pr.priority,
        status: pr.status,
        submittedAt: new Date('2026-08-14T03:00:00Z'),
        subtotal,
        vatAmount,
        totalAmount: subtotal + vatAmount,
        ...(pr.status === 'approved'
          ? { approvedById: hr.user.id, approvedAt: new Date('2026-08-15T04:00:00Z') }
          : {}),
        items: {
          create: pr.items.map((i, index) => ({
            sortOrder: index,
            name: i.name,
            quantity: i.quantity,
            unitLabel: i.unitLabel,
            unitPrice: i.unitPrice,
            lineTotal: i.quantity * i.unitPrice,
          })),
        },
      },
    });

    await prisma.purchaseRequestEvent.create({
      data: {
        requestId: created.id,
        action: 'submit',
        toStatus: 'pending',
        actorId: pr.requester.userId,
        actorName: `${pr.requester.firstName} ${pr.requester.lastName}`,
        reason: 'ส่งขออนุมัติ',
      },
    });
    if (pr.status === 'approved') {
      await prisma.purchaseRequestEvent.create({
        data: {
          requestId: created.id,
          action: 'approve',
          fromStatus: 'pending',
          toStatus: 'approved',
          actorId: hr.user.id,
          actorName: hr.user.fullName,
          reason: 'อนุมัติตามความจำเป็นของงาน',
        },
      });
    }
  }

  // ---- ใบเสนอราคาตัวอย่าง --------------------------------------------------
  const quotationExists = await prisma.salesDocument.findFirst({
    where: { companyId: rusty.id, docType: 'quotation' },
  });
  if (!quotationExists) {
    const items = [
      { name: 'ผลิตคอนเทนต์วิดีโอสั้น 15 วินาที', quantity: 8, unitLabel: 'คลิป', unitPrice: 12000 },
      { name: 'ถ่ายทำในสตูดิโอ (เต็มวัน)', quantity: 1, unitLabel: 'วัน', unitPrice: 25000 },
      { name: 'ค่าเดินทางนอกสถานที่', quantity: 2, unitLabel: 'ครั้ง', unitPrice: 3500 },
    ];
    const subtotal = items.reduce((s, i) => s + i.quantity * i.unitPrice, 0);
    const vatAmount = Math.round(subtotal * 0.07 * 100) / 100;

    await prisma.salesDocument.create({
      data: {
        companyId: rusty.id,
        docType: 'quotation',
        docNumber: 'QT-2569-0001',
        status: 'sent',
        issueDate: d('2026-08-14'),
        validUntil: d('2026-09-13'),
        issuerSnapshot: {
          name: rusty.legalName,
          taxId: rusty.taxId,
          branchName: rusty.branchName,
          address: '199/12 อาคารรัสตี้ ชั้น 8 ซอยทองหล่อ 10 ถนนสุขุมวิท แขวง/ตำบลคลองตันเหนือ เขต/อำเภอวัฒนา กรุงเทพมหานคร 10110',
          phone: rusty.phone,
          email: rusty.email,
          authorizedSigner: rusty.authorizedSigner,
          signerPosition: rusty.signerPosition,
          bankName: rusty.bankName,
          bankAccountName: rusty.bankAccountName,
          bankAccountNo: rusty.bankAccountNo,
          vatRegistered: true,
        },
        customerName: 'บริษัท ครีเอทีฟมีเดีย จำกัด',
        customerTaxId: '0105560001234',
        customerBranch: 'สำนักงานใหญ่',
        customerAddress: '45/7 ถนนรัชดาภิเษก แขวงดินแดง เขตดินแดง กรุงเทพมหานคร 10400',
        customerPhone: '02-111-2222',
        contactPerson: 'คุณสมชาย ผู้จัดการฝ่ายการตลาด',
        subtotal,
        vatMode: 'exclusive',
        vatRate: 7,
        vatBase: subtotal,
        vatAmount,
        grandTotal: subtotal + vatAmount,
        netPayable: subtotal + vatAmount,
        depositPercent: 50,
        depositAmount: Math.round((subtotal + vatAmount) * 0.5 * 100) / 100,
        terms: rusty.quotationTerms,
        notes: 'ขอบคุณที่ให้ความสนใจบริการของเราครับ',
        createdById: hr.user.id,
        items: {
          create: items.map((i, index) => ({
            sortOrder: index,
            name: i.name,
            quantity: i.quantity,
            unitLabel: i.unitLabel,
            unitPrice: i.unitPrice,
            lineTotal: i.quantity * i.unitPrice,
          })),
        },
      },
    });
  }

  // ---- ทะเบียนระบบภายนอก (ใช้แสดงในหน้าตั้งค่า) ------------------------------
  await prisma.externalSystem.upsert({
    where: { companyId_slug: { companyId: rusty.id, slug: 'catering' } },
    update: { name: 'หม้อโปรด (catering)', mode: 'db', authType: 'none' },
    create: {
      companyId: rusty.id,
      slug: 'catering',
      name: 'หม้อโปรด (catering)',
      mode: 'db',
      authType: 'none',
    },
  });
  await prisma.externalSystem.upsert({
    where: { companyId_slug: { companyId: rusty.id, slug: 'van' } },
    update: { name: 'thenext vip (รถตู้ให้เช่าพร้อมคนขับ)', mode: 'db', authType: 'none' },
    create: {
      companyId: rusty.id,
      slug: 'van',
      name: 'thenext vip (รถตู้ให้เช่าพร้อมคนขับ)',
      mode: 'db',
      authType: 'none',
    },
  });

  console.log('\n✅ seed complete\n');
  console.log('  บัญชีเจ้าของระบบ');
  console.log(`  ${'ชื่อผู้ใช้'.padEnd(24)} ${'Role'.padEnd(12)} รหัสผ่าน`);
  console.log(`  ${OWNER_USERNAME.padEnd(24)} ${'owner'.padEnd(12)} ${OWNER_PASSWORD}`);
  console.log(`  (หรือใช้อีเมล ${OWNER_EMAIL} ก็ได้)\n`);

  console.log('  บัญชีพนักงาน (รหัสผ่านเดียวกันทุกบัญชี):');
  console.log(`  ${'อีเมล'.padEnd(26)} ${'Role'.padEnd(12)} ชื่อ`);
  for (const p of people) {
    console.log(`  ${p.email.padEnd(26)} ${p.role.padEnd(12)} ${p.fullName}`);
  }
  console.log(`\n  รหัสผ่าน: ${DEMO_PASSWORD}`);
  console.log('\n  ⚠️  เปลี่ยนรหัสผ่านทุกบัญชีก่อนเปิดใช้งานจริง\n');
}

async function upsertCompany(data) {
  return prisma.company.upsert({ where: { code: data.code }, update: data, create: data });
}

/** Create a leave request and move the matching balance if it is approved. */
async function seedLeave({ employee, type, start, end, days, status, reason, createdBy, approvedBy, manual = false }) {
  const exists = await prisma.leaveRequest.findFirst({
    where: { employeeId: employee.id, leaveTypeId: type.id, startDate: d(start) },
  });
  if (exists) return exists;

  const request = await prisma.leaveRequest.create({
    data: {
      companyId: employee.companyId,
      employeeId: employee.id,
      leaveTypeId: type.id,
      startDate: d(start),
      endDate: d(end),
      totalDays: days,
      reason,
      status,
      isManualEntry: manual,
      createdById: createdBy.id,
      ...(status === 'approved'
        ? { approvedById: approvedBy?.id ?? createdBy.id, approvedAt: new Date() }
        : {}),
    },
  });

  if (status === 'approved') {
    const balance = await prisma.leaveBalance.findUnique({
      where: {
        employeeId_leaveTypeId_year: { employeeId: employee.id, leaveTypeId: type.id, year: YEAR },
      },
    });
    if (balance) {
      const used = Number(balance.used) + days;
      await prisma.leaveBalance.update({
        where: { id: balance.id },
        data: { used, remaining: Number(balance.totalQuota) - used },
      });
    }
  }
  return request;
}

main()
  .catch((err) => {
    console.error('\n❌ seed failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
