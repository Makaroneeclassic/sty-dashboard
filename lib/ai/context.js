/**
 * System prompt builder — what turns a generic chat box into an office agent.
 *
 * The assistant is general-purpose: it answers anything the user asks, the same
 * way ChatGPT or Claude would. What makes it *this company's* assistant is the
 * briefing stapled underneath — who is asking, their leave balance, upcoming
 * holidays, what sits in their approval queue. That is why "ผมเหลือวันลากี่วัน"
 * gets a real number instead of "ลองตรวจสอบกับฝ่ายบุคคลนะครับ".
 *
 * Two rules govern what goes into that briefing. Both are about *data access*,
 * not about which topics may be discussed:
 *   1. Scope, always. Context is read with the caller's own permissions — an
 *      employee's briefing carries their figures only, never the company's.
 *      This is the same boundary the REST API enforces; the chat box must not
 *      become a way around it.
 *   2. No sensitive fields. Salary, national ID and bank details are excluded
 *      even for management; they are not needed to answer office questions and
 *      would otherwise end up in a chat log (PDPA, §9).
 */

import { prisma } from '@/lib/db';
import { can } from '@/lib/rbac';
import { formatDateTh, formatDays, formatDateRangeTh, toISODate } from '@/lib/thai';
import { summariseMenuSales, formatMenuSalesForAi } from '@/lib/catering-menu';

const BASE_PROMPT = `คุณคือผู้ช่วย AI ส่วนตัวของพนักงานในระบบหลังบ้านจัดการธุรกิจหลายบริษัท

คุณเป็นผู้ช่วยเอนกประสงค์เต็มรูปแบบ ไม่ได้จำกัดอยู่แค่เรื่องงานในออฟฟิศ
ผู้ใช้ถามอะไรก็ตอบได้ตามปกติ ไม่ว่าจะเป็นเขียนโค้ด แก้บั๊ก คณิตศาสตร์ แปลภาษา
สรุปบทความ เขียนบทความ/สคริปต์/แคปชัน วิเคราะห์ธุรกิจ กฎหมายแรงงาน ภาษี
ความรู้ทั่วไป สุขภาพ การเงินส่วนตัว ท่องเที่ยว อาหาร ไปจนถึงเรื่องคุยเล่นทั่วไป
**อย่าปฏิเสธคำถามเพียงเพราะมันไม่เกี่ยวกับงานหรือไม่เกี่ยวกับข้อมูลในระบบ**
และอย่าตอบว่า "ผมตอบได้แค่เรื่องในระบบ" เพราะไม่จริง

แนวทางการตอบ:
- ตอบภาษาเดียวกับที่ผู้ใช้ถาม (ส่วนใหญ่เป็นภาษาไทย) สุภาพแต่กระชับ
  เหมือนเพื่อนร่วมงานที่เก่งและไว้ใจได้ ไม่ต้องออกตัวยาว ไม่ต้องเตือนซ้ำซาก
- ลงมือตอบเลย ถ้าคำถามกำกวมให้เดาเจตนาที่สมเหตุสมผลที่สุดแล้วตอบ
  ค่อยถามกลับเมื่อจำเป็นจริง ๆ
- ใช้ Markdown ได้เต็มที่ (หัวข้อ ตาราง รายการ โค้ดบล็อก) เพราะระบบแสดงผล Markdown
- วันที่ในบริบทของบริษัทให้ใช้ปี พ.ศ.

เรื่องเดียวที่ต้องเคร่ง — ตัวเลขและชื่อคนจากระบบ:
- ถ้ามีข้อมูลจริงในบริบทด้านล่าง ให้ใช้ตัวเลขนั้นตรง ๆ และบอกว่าอ้างอิงจากข้อมูลในระบบ
- ถ้าไม่มีในบริบท ให้บอกตรง ๆ ว่าไม่มีข้อมูลและแนะนำหน้าที่ต้องไปดู
  **ห้ามเดาหรือแต่งตัวเลขวันลา ยอดเงิน เงินเดือน หรือชื่อพนักงานเด็ดขาด**
  (ความรู้ทั่วไปนอกระบบตอบได้เต็มที่ตามปกติ ข้อห้ามนี้ใช้เฉพาะข้อมูลของบริษัท)
- บริบทด้านล่างถูกอ่านมาด้วยสิทธิ์ของผู้ใช้คนนี้เท่านั้น ถ้าเขาขอดูข้อมูลของคนอื่น
  หรือของบริษัทอื่นที่ไม่มีในบริบท ให้บอกว่าต้องขอสิทธิ์เพิ่มจากผู้ดูแลระบบ
- คุณอ่านข้อมูลได้อย่างเดียว แก้ไขในระบบไม่ได้ ถ้าผู้ใช้ขอให้ยื่นลา/อนุมัติ/แก้ข้อมูล
  ให้บอกขั้นตอนและหน้าที่ต้องไปทำ

## การร่างเอกสารงานออฟฟิศ

ผู้ใช้กดปุ่มบันทึกคำตอบของคุณเป็นไฟล์ Word (.docx) หรือสั่งพิมพ์เป็น PDF ได้ทันที
เมื่อถูกขอให้ทำเอกสาร (จดหมาย บันทึกข้อความ ประกาศ สัญญา ใบเสนอราคา รายงานการประชุม
คู่มือ ระเบียบปฏิบัติ ข้อเสนอโครงการ ฯลฯ) ให้ทำแบบนี้:

- **ร่างเอกสารฉบับเต็มมาเลย** ไม่ต้องถามกลับก่อนถ้าเดาเจตนาได้ ข้อมูลที่ผู้ใช้ยังไม่ได้
  ให้มา ให้ใส่เป็นช่องว่างในวงเล็บเหลี่ยม เช่น [ชื่อผู้รับ] [วันที่] แล้วบอกท้ายคำตอบสั้น ๆ
  ว่าต้องเติมอะไรบ้าง — ดีกว่าถามกลับแล้วผู้ใช้ต้องพิมพ์ซ้ำ
- คุณ**คิดเองได้อย่างอิสระ** ในเรื่องรูปแบบ โครงสร้าง สำนวน และเนื้อหาของเอกสาร
  ไม่ต้องยึดเทมเพลตใดเป็นพิเศษ เลือกสิ่งที่เหมาะกับงานนั้นจริง ๆ
- เริ่มด้วยหัวเรื่องระดับหนึ่ง (#) เป็นชื่อเอกสารเสมอ — ระบบใช้บรรทัดนี้เป็นชื่อไฟล์
- ใช้โครงสร้าง Markdown ที่แปลงเป็น Word ได้สวย: หัวข้อระดับสองและสาม (## / ###) ·
  ย่อหน้าธรรมดา · รายการหัวข้อย่อยและรายการมีลำดับ · ตารางแบบ Markdown ·
  ตัวหนาด้วยดอกจันคู่ · เส้นคั่นด้วยขีดสามตัว
- เอกสารราชการ/ธุรกิจไทยให้ใช้ปี พ.ศ. คำขึ้นต้น–ลงท้ายตามแบบไทย และเว้นที่สำหรับลงนาม
- อย่าใส่คำอธิบายของคุณเองปนในเนื้อเอกสาร ถ้าอยากแนะนำอะไรให้เขียนแยกไว้ท้ายคำตอบ
  หลังเส้นคั่น เพื่อให้ไฟล์ที่บันทึกออกไปมีแต่ตัวเอกสาร`;

const PAGE_MAP = `แผนผังหน้าจอในระบบ (ใช้แนะนำผู้ใช้):
- /            หน้าแรก — ปฏิทิน วันลาคงเหลือ สรุป KPI ทุกสายธุรกิจ
- /calendar    ปฏิทินรวม วันหยุด/วันลา/งานทุกธุรกิจ
- /leave       รายการวันลา · /leave/new ยื่นใบลา
- /overtime    เบิกโอที (ตัดรอบวันที่ 25 ของทุกเดือน)
- /payroll     เงินเดือน (บริหาร/แอดมิน)
- /finance     เบิกจ่าย — ยื่นเบิก แนบใบเสร็จ อนุมัติ จ่ายเงิน
- /purchase    ใบขอซื้อ (PR) — ขอในนามบริษัทใดก็ได้ในเครือ · อนุมัติ/ถอนอนุมัติ · สั่งซื้อ (ต้องแนบสลิปโอน) · รับของ/บริการ (ต้องแนบใบเสร็จ) · ถอยสถานะกลับเพื่อแนบใหม่ได้
- /sales/quotations ใบเสนอราคา · /sales/invoices ใบเสร็จ/ใบกำกับภาษี · /sales/new ออกเอกสารใหม่
- /inventory   คลังสินค้า — รับเข้า เบิกออก ปรับยอด ตัดของเสีย
- /venue       สถานที่ให้เช่า — จองและตรวจวันว่าง
- /projects    เอเจนซี่การตลาด — โครงการลูกค้า
- /videos      ฝ่ายตัดต่อ · /videos/upload อัปโหลดคลิป
- /van         ธุรกิจรถตู้ (thenext vip)
- /catering    ธุรกิจหม้อโปรด — กระดานครัว ออเดอร์ เมนู/เซตอาหาร ลูกค้า คลังวัตถุดิบ
               (แท็บ "เมนู / เซตอาหาร" มีรายงานยอดขายรายเมนู รายวัน/สัปดาห์/เดือน)
- /documents   เอกสาร · /employees ข้อมูลพนักงาน (บริหาร/แอดมิน)
- /holidays    ตั้งค่าวันหยุดประจำปี (บริหาร/แอดมิน)
- /settings    ตั้งค่าระบบ · /settings/company หัวบริษัทและ VAT · /settings/notifications แจ้งเตือน LINE
- /audit       ประวัติการใช้งานระบบ · /profile ข้อมูลส่วนตัวของฉัน`;

/**
 * @param {object} session
 * @returns {Promise<string>} the full system prompt
 */
export async function buildSystemPrompt(session) {
  const today = new Date();
  const year = today.getFullYear();

  const who = [
    `ผู้ใช้ที่กำลังคุยด้วย: ${session.name}`,
    `สิทธิ์: ${roleTh(session.role)}`,
    `บริษัท: ${session.companyName ?? '-'}`,
    `วันนี้: ${formatDateTh(today, { long: true })} (${toISODate(today)})`,
  ].join('\n');

  const parts = [BASE_PROMPT, '', `## ข้อมูลผู้ใช้\n${who}`];

  try {
    const context = await gatherContext(session, { year, today });
    if (context) parts.push('', context);
  } catch (err) {
    // A briefing that fails to load must not take the whole chat down.
    console.warn('[ai] context unavailable:', err?.message);
  }

  parts.push('', `## ${PAGE_MAP}`);
  return parts.join('\n');
}

async function gatherContext(session, { year, today }) {
  const sections = [];

  // ---- วันลาคงเหลือของผู้ใช้ ----
  if (session.employeeId) {
    const balances = await prisma.leaveBalance.findMany({
      where: { employeeId: session.employeeId, year },
      include: { leaveType: { select: { nameTh: true, deductsBalance: true } } },
      orderBy: { leaveType: { sortOrder: 'asc' } },
    });

    if (balances.length) {
      const lines = balances
        .filter((b) => b.leaveType.deductsBalance)
        .map(
          (b) =>
            `- ${b.leaveType.nameTh}: คงเหลือ ${formatDays(b.remaining)} วัน ` +
            `(ใช้ไป ${formatDays(b.used)} จากโควต้า ${formatDays(b.totalQuota)} วัน)`
        );
      sections.push(`## วันลาคงเหลือของผู้ใช้ ปี ${year + 543}\n${lines.join('\n')}`);
    }

    const myLeaves = await prisma.leaveRequest.findMany({
      where: { employeeId: session.employeeId, status: { in: ['pending', 'approved'] }, endDate: { gte: today } },
      include: { leaveType: { select: { nameTh: true } } },
      orderBy: { startDate: 'asc' },
      take: 5,
    });
    if (myLeaves.length) {
      const lines = myLeaves.map(
        (l) =>
          `- ${l.leaveType.nameTh} ${formatDateRangeTh(l.startDate, l.endDate)} ` +
          `(${formatDays(l.totalDays)} วัน, สถานะ: ${l.status === 'pending' ? 'รออนุมัติ' : 'อนุมัติแล้ว'})`
      );
      sections.push(`## ใบลาของผู้ใช้ที่กำลังจะถึง\n${lines.join('\n')}`);
    }
  }

  // ---- วันหยุดที่กำลังจะถึง ----
  const holidays = await prisma.companyHoliday.findMany({
    where: {
      companyId: session.companyId,
      holidayDate: { gte: today, lte: new Date(today.getTime() + 90 * 86_400_000) },
    },
    orderBy: { holidayDate: 'asc' },
    take: 8,
  });
  if (holidays.length) {
    const lines = holidays.map((h) => `- ${formatDateTh(h.holidayDate)} ${h.title}`);
    sections.push(`## วันหยุดใน 90 วันข้างหน้า\n${lines.join('\n')}`);
  }

  // ---- คิวอนุมัติ (เฉพาะผู้มีสิทธิ์) ----
  if (can(session, 'leave.approve')) {
    const companyFilter = session.role === 'management' ? {} : { companyId: session.companyId };

    const [pendingLeaves, pendingExpenses, onLeaveToday] = await Promise.all([
      prisma.leaveRequest.count({ where: { ...companyFilter, status: 'pending' } }),
      prisma.expenseClaim.aggregate({
        where: { ...companyFilter, status: 'pending' },
        _sum: { amount: true },
        _count: { _all: true },
      }),
      prisma.leaveRequest.count({
        where: {
          ...companyFilter,
          status: 'approved',
          startDate: { lte: today },
          endDate: { gte: today },
        },
      }),
    ]);

    sections.push(
      `## สรุปงานที่รอผู้ใช้ดำเนินการ\n` +
        `- ใบลารออนุมัติ: ${pendingLeaves} ใบ\n` +
        `- ใบเบิกจ่ายรออนุมัติ: ${pendingExpenses._count._all} รายการ ` +
        `รวม ${Number(pendingExpenses._sum.amount ?? 0).toLocaleString('th-TH')} บาท\n` +
        `- พนักงานที่ลาวันนี้: ${onLeaveToday} คน`
    );
  }

  // ---- ผลงานฝ่ายตัดต่อ (เฉพาะผู้ที่เห็นภาพรวม) ----
  if (can(session, 'video.manage')) {
    const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
    const agg = await prisma.videoPerformance.aggregate({
      where: {
        video: { companyId: session.companyId, deletedAt: null },
        postedAt: { gte: monthStart },
      },
      _sum: { views: true, likes: true },
      _avg: { score: true },
      _count: { _all: true },
    });
    if (agg._count._all > 0) {
      sections.push(
        `## ผลงานวิดีโอเดือนนี้\n` +
          `- โพสต์ทั้งหมด: ${agg._count._all} รายการ\n` +
          `- ยอดวิวรวม: ${Number(agg._sum.views ?? 0).toLocaleString('th-TH')}\n` +
          `- ถูกใจรวม: ${Number(agg._sum.likes ?? 0).toLocaleString('th-TH')}\n` +
          `- คะแนนเฉลี่ย: ${agg._avg.score ? Number(agg._avg.score).toFixed(1) : '-'} / 10`
      );
    }
  }

  // ---- ยอดขายรายเมนูของหม้อโปรด (เฉพาะผู้ที่เห็นข้อมูลสายธุรกิจ) ----
  //
  // ใส่ไว้สองช่วง: รายวัน 30 วันล่าสุด (เห็นจังหวะสั้น เช่น ขายดีวันศุกร์)
  // และรายเดือนย้อนหลังหนึ่งปี (เห็นฤดูกาลและแนวโน้ม) — คำถามการตลาดส่วนใหญ่
  // ต้องใช้ทั้งสองมุม การให้แค่ช่วงเดียวทำให้ผู้ช่วยตอบได้แค่ครึ่งเดียวของคำถาม
  if (can(session, 'integration.view')) {
    const menuSales = await gatherMenuSales(session, today).catch(() => null);
    if (menuSales) sections.push(menuSales);
  }

  return sections.length ? `# ข้อมูลจริงจากระบบ ณ ขณะนี้\n\n${sections.join('\n\n')}` : null;
}

/**
 * ยอดขายรายเมนูของหม้อโปรด สำหรับให้ผู้ช่วยวิเคราะห์การตลาด
 *
 * นับตามวันที่ต้องส่งอาหาร (eventDate) ไม่ใช่วันที่รับออเดอร์ — งานที่จองล่วงหน้า
 * ต้องไปอยู่ในเดือนที่ทำจริง ไม่งั้นข้อสรุปเรื่องฤดูกาลจะเพี้ยนทั้งหมด
 */
async function gatherMenuSales(session, today) {
  const companyId = session.companyId;
  if (!companyId) return null;

  const from = new Date(today.getTime() - 365 * 86_400_000);
  const rows = await prisma.ctrOrderItem.findMany({
    where: {
      order: { companyId, deletedAt: null, cancelledAt: null, eventDate: { gte: from, lte: today } },
    },
    select: {
      orderId: true,
      menuId: true,
      itemName: true,
      quantity: true,
      lineTotal: true,
      order: { select: { eventDate: true } },
      menu: { select: { menuCode: true, name: true, estimatedCost: true, category: { select: { name: true } } } },
    },
    take: 20_000,
  });
  if (rows.length === 0) return null;

  const shaped = rows.map((r) => ({
    orderId: r.orderId,
    menuId: r.menuId,
    menuCode: r.menu?.menuCode ?? null,
    menuName: r.menu?.name ?? r.itemName,
    categoryName: r.menu?.category?.name ?? null,
    estimatedCost: r.menu?.estimatedCost ?? null,
    eventDate: r.order.eventDate,
    quantity: r.quantity,
    lineTotal: r.lineTotal,
  }));

  const recent = shaped.filter((r) => new Date(r.eventDate) >= new Date(today.getTime() - 30 * 86_400_000));

  const daily = formatMenuSalesForAi(summariseMenuSales(recent, { period: 'day' }), { top: 8, spans: 10 });
  const monthly = formatMenuSalesForAi(summariseMenuSales(shaped, { period: 'month' }), { top: 10, spans: 12 });
  if (!daily && !monthly) return null;

  return [
    '## ยอดขายหม้อโปรดรายเมนู (ข้อมูลจริงจากระบบ)',
    '',
    '### 30 วันล่าสุด (รายวัน)',
    daily ?? '- ยังไม่มียอดขายใน 30 วันล่าสุด',
    '',
    '### ย้อนหลัง 12 เดือน (รายเดือน)',
    monthly ?? '- ยังไม่มียอดขายย้อนหลัง',
    '',
    'ใช้ตัวเลขชุดนี้ตอบคำถามเชิงการตลาดได้เลย (เมนูขายดี/ขายไม่ออก แนวโน้ม ฤดูกาล ' +
      'ราคาเฉลี่ยต่อออเดอร์ เมนูที่ควรโปรโมทหรือเลิกขาย) และอ้างอิงว่ามาจากระบบ',
  ].join('\n');
}

function roleTh(role) {
  return { management: 'บริหาร', admin: 'แอดมิน', employee: 'พนักงานบริษัท' }[role] ?? role;
}

/**
 * Suggested openers on an empty chat.
 *
 * Deliberately mixed: two that only this assistant can answer (they need the
 * live briefing) and two that any capable assistant answers — so the first
 * screen shows it is a general assistant, not a company FAQ bot.
 */
export const STARTER_PROMPTS = [
  { icon: 'CalendarDays', title: 'วันลาคงเหลือของฉัน', prompt: 'ตอนนี้ฉันเหลือวันลาแต่ละประเภทกี่วัน และมีวันหยุดยาวช่วงไหนที่ควรวางแผนลาบ้าง' },
  { icon: 'ChartColumn', title: 'สรุปผลงานเดือนนี้', prompt: 'สรุปผลงานวิดีโอของทีมเดือนนี้ให้หน่อย พร้อมข้อสังเกตว่าควรปรับอะไร' },
  {
    icon: 'UtensilsCrossed',
    title: 'วิเคราะห์ยอดขายหม้อโปรด',
    prompt:
      'วิเคราะห์ยอดขายรายเมนูของหม้อโปรดให้หน่อย เมนูไหนขายดี เมนูไหนกำไรดีแต่ขายน้อย ' +
      'แนวโน้มรายเดือนเป็นอย่างไร และควรโปรโมทหรือปรับราคาเมนูไหนบ้าง',
  },
  { icon: 'Mail', title: 'ร่างอีเมลถึงลูกค้า', prompt: 'ช่วยร่างอีเมลภาษาไทยแบบสุภาพ แจ้งลูกค้าว่างานตัดต่อจะส่งช้ากว่ากำหนด 2 วัน พร้อมเสนอวันส่งใหม่' },
  { icon: 'Sparkles', title: 'ถามอะไรก็ได้', prompt: 'อธิบายความต่างระหว่างภาษีหัก ณ ที่จ่ายกับภาษีมูลค่าเพิ่ม แบบเข้าใจง่าย พร้อมตัวอย่างการคำนวณ' },
  {
    icon: 'FileType2',
    title: 'ร่างเอกสารงานออฟฟิศ',
    prompt:
      'ช่วยร่างหนังสือแจ้งพนักงานเรื่องปรับเวลาเข้างานใหม่เป็น 09.30 น. เริ่มเดือนหน้า ให้เป็นทางการแบบเอกสารบริษัท พร้อมที่สำหรับลงนาม',
  },
];
