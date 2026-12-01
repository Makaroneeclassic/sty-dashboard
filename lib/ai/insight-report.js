/**
 * ประกอบ prompt และ schema ของหน้า /insights — ส่วนที่ไม่แตะฐานข้อมูล
 *
 * แยกจาก lib/ai/insights.js เพราะที่นั่น import `next/headers` (ผ่าน company-filter)
 * ซึ่งโหลดได้เฉพาะในรันไทม์ของ Next — ไฟล์นี้เป็นฟังก์ชันบริสุทธิ์ล้วน รับตัวเลข
 * ที่คำนวณเสร็จแล้วเข้ามาแล้วคืนข้อความ สคริปต์ตรวจสอบ (node ล้วน) จึง import
 * มาทดสอบได้ว่าตัวเลขในตารางที่ส่งโมเดลตรงกับตัวเลขในฐานข้อมูลตัวต่อตัว
 *
 * การทดสอบข้อนั้นได้จริงคือเหตุผลที่แยกไฟล์ — หลักการข้อ 1 ("ตัวเลขมาจากฐานข้อมูล
 * ไม่ใช่จากโมเดล") จะเป็นแค่คำพูดถ้าตรวจอัตโนมัติไม่ได้
 */

import { EXPENSE_CATEGORIES } from '../financial.js';

/**
 * ข้อจำกัดทางบัญชีสามข้อ — ต้องอยู่ในทุก prompt
 *
 * หน้า /financial แสดงข้อจำกัดนี้ถาวรใต้ตาราง (FinancialDashboard.js) โมเดลที่สรุป
 * ตัวเลขชุดเดียวกันต้องไม่ทำข้อจำกัดนี้หาย ไม่งั้นคำแนะนำจะพูดเหมือนอ่านงบการเงิน
 * จริง ทั้งที่เป็นรายงานบริหารจากข้อมูลปฏิบัติการ
 */
export const ACCOUNTING_CAVEATS = `ข้อจำกัดของตัวเลขชุดนี้ (ต้องคำนึงถึงทุกครั้งที่สรุป):
1. รายได้นับตามเกณฑ์คงค้าง — นับในเดือนที่ให้บริการ/ส่งมอบงาน (มูลค่าก่อน VAT) ไม่ว่าจะเก็บเงินแล้วหรือยัง ยอดที่ยังไม่เก็บอยู่ในลูกหนี้ (AR) · มัดจำที่รับก่อนวันงานเป็นเงินรับล่วงหน้า (หนี้สิน) ไม่ใช่รายได้
2. ค่าใช้จ่ายนับตอนเงินออก — ใบเบิกจ่ายนับเมื่อจ่าย เงินทดรองนับเมื่อโอน ใบขอซื้อนับเมื่อสั่งซื้อ/โอนเงิน เงินเดือนนับเมื่อปิดรอบ ใบที่รออนุมัติหรืออนุมัติแล้วแต่ยังไม่จ่ายยังไม่ถือเป็นค่าใช้จ่าย (อยู่ในภาระรอจ่าย)
3. ไม่มีระบบบัญชีคู่ — นี่คือรายงานบริหารจากข้อมูลปฏิบัติการ ไม่ใช่งบการเงินตามมาตรฐาน ใช้ดูแนวโน้มและตัดสินใจ ไม่ใช่ตัวเลขที่ยื่นสรรพากร`;

/**
 * System prompt
 *
 * ต้องบอกบริบทธุรกิจจริง ไม่ใช่ส่งแต่ตัวเลข — ตอนทดสอบส่งตัวเลขเปล่า ๆ โมเดลตอบ
 * คำแนะนำ **การเงินส่วนบุคคล** ("กันเงินสำรองฉุกเฉิน 3-6 เดือน") ให้กับตัวเลขของ
 * บริษัท เพราะไม่รู้ว่าใครอ่านและตัดสินใจอะไรได้
 */
export const SYSTEM = `คุณคือที่ปรึกษาธุรกิจที่ทำงานให้กลุ่มบริษัทไทยขนาดเล็กหลายนิติบุคคลในเครือเดียวกัน
ธุรกิจในเครือมีหลายสาย เช่น รับจัดเลี้ยง/ขายอาหาร · ให้เช่ารถตู้พร้อมคนขับ · ให้เช่าสถานที่ · งานเอเจนซี่สื่อ

ผู้อ่านรายงานนี้คือ **ผู้บริหารของทุกบริษัทในเครือ** ซึ่งตัดสินใจเองได้ทั้งเรื่องราคา การจ้างคน
การตลาด การลดต้นทุน และการเลือกว่าจะโตสายไหน คำแนะนำจึงต้องเป็นการตัดสินใจระดับนั้น
ไม่ใช่คำแนะนำการเงินส่วนบุคคล และไม่ใช่คำแนะนำที่ต้องรอใครอนุมัติ

กติกา:
- ใช้เฉพาะตัวเลขที่ให้มา **ห้ามคิดเลขใหม่หรือเดาตัวเลขที่ไม่มีในตาราง** ถ้าจะอ้างตัวเลข ให้คัดลอกจากตารางตรง ๆ
- ตัวเลขทุกตัวเป็นเงินบาท
- ที่ใดเขียนว่า "ยังไม่บันทึกต้นทุน" ห้ามถือว่าต้นทุนเป็นศูนย์หรือกำไรดี ให้ถือว่า **ไม่รู้** และระบุไว้ใน dataGaps
- ถ้าข้อมูลน้อยเกินกว่าจะสรุปได้ ให้บอกตรง ๆ ใน dataGaps ว่าต้องเก็บข้อมูลอะไรเพิ่ม อย่าแต่งข้อสรุปขึ้นมาเติมให้ครบ
- อย่าเยินยอ ถ้าตัวเลขแย่ให้บอกว่าแย่และแย่ตรงไหน ถ้าบริษัทหนึ่งขาดทุนแต่ยอดรวมยังเป็นบวก ให้พูดถึงบริษัทที่ขาดทุนก่อน
- ตอบเป็นภาษาไทยทุกฟิลด์ กระชับ ประโยคสั้น ไม่ใช้ Markdown ในค่าของฟิลด์
- recommendations ต้องเป็นสิ่งที่ลงมือทำได้จริง ("ขึ้นราคาค่าเช่ารถตู้ต่อทริป 10%") ไม่ใช่คำแนะนำลอย ๆ ("ควรบริหารต้นทุนให้ดีขึ้น")

${ACCOUNTING_CAVEATS}`;

/**
 * Schema ของคำตอบ — ส่งให้ Gemini บังคับโครงสร้าง และเป็นสัญญากับฝั่งหน้าเว็บ
 *
 * `area` ตรงกับที่ผู้ใช้ขอ: การดำเนินงาน · การตลาด · การลดต้นทุน · การเงิน · อื่น ๆ
 * `evidence` คือตัวเลขที่อ้าง ให้ผู้อ่านตรวจย้อนกับกราฟข้างกันได้ว่าโมเดลพูดถึงเลขตัวเดียวกัน
 * `dataGaps` คือช่องที่โมเดลบอกเองว่าข้อมูลขาดตรงไหน — มีค่ากับผู้บริหารเพราะบอกว่า
 * ควรไปเพิ่มการบันทึกที่โมดูลไหน
 */
export const INSIGHT_SCHEMA = {
  type: 'object',
  properties: {
    headline: { type: 'string', description: 'พาดหัวเดียว ตรงประเด็น ไม่เกิน 120 ตัวอักษร' },
    health: { type: 'string', enum: ['good', 'watch', 'risk'] },
    summary: { type: 'string', description: 'สรุป 2-3 ประโยค' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          detail: { type: 'string' },
          evidence: { type: 'string', description: 'ตัวเลขจากตารางที่ใช้อ้าง' },
          severity: { type: 'string', enum: ['high', 'medium', 'low'] },
        },
        required: ['title', 'detail', 'evidence', 'severity'],
      },
    },
    recommendations: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          area: { type: 'string', enum: ['operations', 'marketing', 'cost', 'finance', 'other'] },
          action: { type: 'string', description: 'สิ่งที่ต้องทำ เป็นประโยคคำสั่งสั้น ๆ' },
          why: { type: 'string', description: 'อ้างตัวเลขที่ทำให้ควรทำ' },
          impact: { type: 'string', enum: ['high', 'medium', 'low'] },
          effort: { type: 'string', enum: ['low', 'medium', 'high'] },
          horizon: { type: 'string', enum: ['now', '30d', 'quarter'] },
        },
        required: ['area', 'action', 'why', 'impact', 'effort', 'horizon'],
      },
    },
    risks: {
      type: 'array',
      items: {
        type: 'object',
        properties: { title: { type: 'string' }, detail: { type: 'string' } },
        required: ['title', 'detail'],
      },
    },
    dataGaps: { type: 'array', items: { type: 'string' } },
  },
  required: ['headline', 'health', 'summary', 'findings', 'recommendations', 'risks', 'dataGaps'],
};

/**
 * ป้ายภาษาไทยของ area/health — ส่งต่อจาก insight-labels.js
 *
 * ตัวจริงอยู่ไฟล์นั้นเพราะหน้าเว็บฝั่ง client ต้องใช้ด้วย แต่ import ไฟล์นี้ไม่ได้
 * (ลาก lib/financial.js → Prisma เข้า bundle) ส่งต่อไว้ที่นี่เพื่อให้ผู้เรียกฝั่ง
 * เซิร์ฟเวอร์และสคริปต์ตรวจสอบยังเห็นผิวเดียวกับ INSIGHT_SCHEMA
 */
export { AREA_LABELS, HEALTH_LABELS } from './insight-labels.js';

// ---------- ตัวช่วยจัดรูปตัวเลขสำหรับ prompt -----------------------------------

/** จำนวนเงินแบบกระชับ ไม่มีสัญลักษณ์ — prompt ประกาศหน่วยไว้แล้วว่าเป็นบาท */
const money = (v) => (v == null ? '—' : Math.round(Number(v)).toLocaleString('en-US'));

/** เปอร์เซ็นต์ — null แปลว่าคำนวณไม่ได้ (ฐานเป็นศูนย์) ไม่ใช่ 0% */
const pct = (v) => (v == null ? '—' : `${Number(v).toFixed(1)}%`);

/** ตาราง Markdown จากหัวคอลัมน์และแถว — รูปแบบเดียวทุก prompt ในไฟล์นี้ */
function table(headers, rows) {
  if (!rows.length) return '(ไม่มีข้อมูล)';
  return [
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.join(' | ')} |`),
  ].join('\n');
}

/** ตารางแนวโน้มรายเดือน — ตัดเหลือ N เดือนท้ายและบอก coverage ตรง ๆ */
function trendTable(trend, limit = 12) {
  const shown = trend.slice(-limit);
  const note =
    trend.length > shown.length ? `\n(แสดง ${shown.length} เดือนท้ายจากทั้งหมด ${trend.length} เดือน)` : '';
  return (
    table(
      ['เดือน', 'รายรับ', 'รายจ่าย', 'กำไร', 'margin'],
      shown.map((t) => [t.fullLabel ?? t.label, money(t.revenue), money(t.expense), money(t.profit), pct(t.margin)])
    ) + note
  );
}

/** ตารางแยกนิติบุคคล — ตารางที่ทำให้เห็นว่าบริษัทไหนขาดทุนแม้ยอดรวมจะเป็นบวก */
function companyTable(companies) {
  if (!companies?.rows?.length) return null;
  return [
    table(
      ['บริษัท', 'รายรับ', 'รายจ่าย', 'กำไร', 'margin', 'VAT'],
      companies.rows.map((c) => [
        `${c.code} ${c.name}`,
        money(c.revenue),
        money(c.expense),
        money(c.profit),
        pct(c.margin),
        c.vatRegistered ? 'จด' : 'ไม่จด',
      ])
    ),
    `ยอดรวมเครือ: รายรับ ${money(companies.totals.revenue)} · รายจ่าย ${money(companies.totals.expense)} · กำไร ${money(companies.totals.profit)} · margin ${pct(companies.totals.margin)}`,
  ].join('\n');
}

/**
 * ตารางแยกสายธุรกิจ
 *
 * แถวที่ `cost === null` เขียนว่า "ยังไม่บันทึกต้นทุน" และ **ไม่ใส่กำไร/margin เลย**
 * — ใส่ขีดไว้ยังเสี่ยงให้โมเดลตีความเป็นศูนย์ การเขียนเป็นคำจึงชัดกว่า
 */
function businessTable(business) {
  if (!business?.rows?.length) return '(ยังไม่มีสายธุรกิจที่เปิดใช้งาน)';

  const rows = business.rows.map((r) => [
    r.name,
    money(r.revenue),
    r.cost == null
      ? '**ยังไม่บันทึกต้นทุน**'
      : r.allocatedCost > 0
        ? `${money(r.cost)} (รวมใบเบิก/ทดรอง/จัดซื้อที่ระบุสายนี้ ${money(r.allocatedCost)})`
        : money(r.cost),
    r.cost == null ? 'ไม่ทราบ (ยังไม่มีข้อมูลต้นทุน)' : money(r.profit),
    r.cost == null ? 'ไม่ทราบ' : pct(r.margin),
    String(r.jobs ?? 0),
    r.error ? `อ่านข้อมูลไม่สำเร็จ: ${r.error}` : '',
  ]);

  const missing = business.rows.filter((r) => r.cost == null).map((r) => r.name);
  const notes = [
    `ยอดรวมสายธุรกิจ: รายรับ ${money(business.totals.revenue)} · ต้นทุนที่บันทึกแล้ว ${money(business.totals.cost)} · งาน ${business.totals.jobs} รายการ`,
    business.totals.costComplete
      ? 'ทุกสายธุรกิจบันทึกต้นทุนครบ — กำไรรายสายเทียบกันได้'
      : `**ต้นทุนไม่ครบ** — ${missing.join(', ')} ยังไม่บันทึกต้นทุน จึงห้ามสรุปว่าสายเหล่านี้กำไรดี และห้ามเทียบ margin ข้ามสายกับสายที่บันทึกครบ`,
  ];

  const oh = business.overhead ?? { office: 0, unassigned: 0 };
  if (oh.office > 0 || oh.unassigned > 0) {
    notes.push(
      `ค่าใช้จ่ายทั่วไปภายในออฟฟิศ (ไม่ปันลงสายใด) ${money(oh.office)} · ค่าใช้จ่ายที่ยังไม่ระบุธุรกิจ ${money(oh.unassigned)} — ` +
        `กำไรรวมของทุกสายต้องหักสองก้อนนี้ก่อนจึงเป็นกำไรจากการดำเนินงาน (${money(business.totals.profit - oh.office - oh.unassigned)})` +
        (oh.unassigned > 0 ? ' · ยอดที่ยังไม่ระบุธุรกิจทำให้ต้นทุนรายสายต่ำกว่าความจริง ให้ระบุใน dataGaps' : '')
    );
  }

  return [
    table(['สายธุรกิจ', 'รายรับ', 'ต้นทุน', 'กำไร', 'margin', 'จำนวนงาน', 'หมายเหตุ'], rows),
    ...notes,
  ].join('\n');
}

/** ตารางหมวดค่าใช้จ่าย — บอกสัดส่วนด้วย เพราะคำแนะนำลดต้นทุนต้องรู้ว่าก้อนไหนใหญ่ */
function categoryTable(byCategory, expense) {
  if (!byCategory?.length) return '(ยังไม่มีค่าใช้จ่ายบันทึกไว้)';
  return table(
    ['หมวดค่าใช้จ่าย', 'ยอด', 'สัดส่วนของรายจ่ายทั้งหมด'],
    byCategory
      .slice()
      .sort((a, b) => b.value - a.value)
      .map((c) => [c.label, money(c.value), expense > 0 ? pct((c.value / expense) * 100) : '—'])
  );
}

/** ลูกหนี้ + ภาระค้างจ่าย — ตัวเลขสภาพคล่องที่คำแนะนำด้านการเงินต้องใช้ */
function cashTable(ar, ap, deposits) {
  const lines = [
    `เงินรับล่วงหน้าจากลูกค้า (มัดจำของงานที่ยังไม่เกิด — หนี้สิน) ${money(deposits?.total ?? 0)} บาท (${deposits?.count ?? 0} ใบ)`,
    `ลูกหนี้คงค้างรวม ${money(ar.total)} บาท (${ar.count} ใบ) — เลยกำหนดชำระ ${money(ar.overdue)} บาท (${ar.overdueCount} ใบ)`,
    table(
      ['อายุหนี้', 'ยอด', 'จำนวนใบ'],
      (ar.aging ?? []).filter((b) => b.count > 0).map((b) => [b.label, money(b.value), String(b.count)])
    ),
    /**
     * ap.expense/advance/purchase เป็น { amount, count } ไม่ใช่ตัวเลข (lib/financial.js:299)
     * — เขียน money(ap.expense) ตรง ๆ ได้ NaN ส่งเข้า prompt ซึ่งโมเดลรายงานกลับมาจริง
     * ว่า "ข้อมูลแสดงเป็น NaN" ตอนทดสอบ ต้องอ่าน .amount
     */
    `ภาระที่อนุมัติแล้วแต่ยังไม่จ่าย ${money(ap.total)} บาท (${ap.count} รายการ) — ` +
      `เบิกจ่าย ${money(ap.expense.amount)} (${ap.expense.count} ใบ) · ` +
      `เงินทดรอง ${money(ap.advance.amount)} (${ap.advance.count} ใบ) · ` +
      `ใบขอซื้ออนุมัติแล้วรอสั่งซื้อ/โอนเงิน ${money(ap.purchase.amount)} (${ap.purchase.count} ใบ)`,
  ];
  if (ar.top?.length) {
    lines.push(
      'ลูกหนี้รายใหญ่:\n' +
        table(
          ['ลูกค้า', 'เลขที่เอกสาร', 'ค้างชำระ', 'เกินกำหนด (วัน)'],
          ar.top.slice(0, 8).map((d) => [
            d.customerName ?? '—',
            d.docNumber ?? '—',
            money(d.outstanding),
            // ชื่อฟิลด์คือ overdueDays (lib/financial.js:283) ไม่ใช่ daysOverdue —
            // เขียนผิดแล้วทุกแถวจะขึ้น "ยังไม่ครบกำหนด" ขัดกับตารางอายุหนี้ด้านบน
            // ในชุดเดียวกัน ซึ่งโมเดลจับความขัดแย้งนี้ได้ตอนทดสอบ
            d.overdueDays > 0 ? String(d.overdueDays) : 'ยังไม่ครบกำหนด',
          ])
        )
    );
  }
  return lines.join('\n\n');
}

/** รายการเตือนที่ lib/financial.js คำนวณมาแล้ว — ไม่คิดเงื่อนไขใหม่ซ้ำที่นี่ */
function alertLines(alerts) {
  if (!alerts?.length) return '(ระบบไม่พบรายการที่ต้องเตือน)';
  return alerts.map((a) => `- [${a.tone}] ${a.title}: ${a.detail}`).join('\n');
}

/** บอกขอบเขตให้โมเดลรู้ว่าตัวเลขชุดนี้ครอบคลุมใคร — กันการสรุปเกินขอบเขต */
function scopeLine(view, months, financial) {
  const where = view.companyId
    ? `บริษัท ${view.companies.find((c) => c.id === view.companyId)?.name ?? 'ที่เลือกไว้'} เท่านั้น`
    : view.companies.length > 1
      ? `ทุกบริษัทในเครือ (${view.companies.length} นิติบุคคล)`
      : 'บริษัทเดียวในระบบ';
  const r = financial?.range;
  const span = r ? `${r.fromLabel} ถึง ${r.toLabel} (${months} เดือน)` : `${months} เดือนย้อนหลังถึงเดือนปัจจุบัน`;
  return `ขอบเขตข้อมูล: ${where} · ช่วงเวลา ${span}`;
}

// ---------- format -------------------------------------------------------------

/**
 * prompt ของโหมดภาพรวม
 *
 * ประกอบจากตัวเลขที่คำนวณเสร็จแล้วเท่านั้น — ไม่คิดเลขใหม่ในฟังก์ชันนี้
 * ยกเว้นสัดส่วนเปอร์เซ็นต์ของหมวดค่าใช้จ่ายที่เป็นการหารตรง ๆ จากตัวเลขเดียวกัน
 */
export function formatGroupInsight(stats) {
  const { financial, business, view, months } = stats;
  const s = financial.summary;

  const parts = [
    '# ภาพรวมธุรกิจทั้งเครือ',
    scopeLine(view, months, financial),
    '',
    '## ยอดรวมช่วงที่ขอ',
    `รายรับ ${money(s.revenue)} · รายจ่าย ${money(s.expense)} · กำไร ${money(s.profit)} · margin ${pct(s.margin)}`,
    `เดือนสุดท้ายของช่วง (${financial.range?.toLabel ?? "เดือนปัจจุบัน"}): รายรับ ${money(s.thisMonth.revenue)} · รายจ่าย ${money(s.thisMonth.expense)} · กำไร ${money(s.thisMonth.profit)} · margin ${pct(s.thisMonth.margin)}`,
    `เทียบกับเดือนก่อนหน้านั้น: รายรับ ${pct(s.change.revenue)} · รายจ่าย ${pct(s.change.expense)} · กำไร ${pct(s.change.profit)}`,
    '',
    '## แนวโน้มรายเดือน',
    trendTable(financial.trend),
  ];

  const byCompany = companyTable(financial.companies);
  if (byCompany) {
    parts.push(
      '',
      '## แยกตามนิติบุคคล',
      'สำคัญ: ยอดรวมของเครืออาจเป็นบวกทั้งที่บางบริษัทขาดทุน ให้ดูรายบริษัทก่อนสรุปภาพรวม',
      byCompany
    );
  }

  parts.push(
    '',
    '## แยกตามสายธุรกิจ',
    businessTable(business),
    '',
    '## โครงสร้างค่าใช้จ่าย',
    categoryTable(financial.byCategory, s.expense),
    '',
    '## สภาพคล่อง',
    cashTable(financial.ar, financial.ap, financial.deposits),
    '',
    '## รายการที่ระบบเตือนไว้แล้ว',
    alertLines(financial.alerts)
  );

  if (financial.topCustomers?.length) {
    parts.push(
      '',
      '## ลูกค้ารายใหญ่ (ตามยอดที่ชำระแล้ว)',
      table(
        // ไม่มีคอลัมน์ "จำนวนใบ" — topCustomers คืนแค่ { name, value } (lib/financial.js)
        // คอลัมน์ที่เป็น 0 ทุกแถวแย่กว่าไม่มีคอลัมน์ เพราะโมเดลอ่านว่า "ไม่มีใบเลย"
        ['ลูกค้า', 'ยอดชำระแล้ว'],
        financial.topCustomers.slice(0, 8).map((c) => [c.name ?? '—', money(c.value)])
      )
    );
  }

  return parts.join('\n');
}

/**
 * prompt ของโหมดสายธุรกิจเดียว
 *
 * ส่งเฉพาะตัวเลขของสายนี้ — เดิมแนบตารางทุกสายและตัวเลขทั้งเครือไปด้วย โมเดลจึงพูดถึง
 * ธุรกิจอื่นปนมาในบทวิเคราะห์ที่ผู้ใช้เลือกดูธุรกิจเดียว (ผู้ใช้แจ้งว่า "โชว์ธุรกิจอื่นติดมา")
 */
export function formatBusinessInsight(stats) {
  const { line, row, view, months, financial, lineTrend = [] } = stats;

  const parts = [
    `# วิเคราะห์สายธุรกิจ: ${line.name}`,
    scopeLine(view, months, financial),
    'ตัวเลขทั้งหมดด้านล่างเป็นของสายธุรกิจนี้เท่านั้น',
    '',
    '## ตัวเลขรวมของช่วง',
    `รายรับ ${money(row.revenue)} · จำนวนงาน ${row.jobs ?? 0} รายการ`,
    row.cost == null
      ? '**ต้นทุนของสายนี้ยังไม่ได้บันทึกในระบบ** — จึงไม่ทราบกำไรและ margin ห้ามถือว่าต้นทุนเป็นศูนย์ และห้ามสรุปว่าสายนี้กำไรดี ให้ระบุเรื่องนี้ใน dataGaps'
      : `ต้นทุน ${money(row.cost)}${row.allocatedCost > 0 ? ` (ต้นทุนงานโดยตรง ${money(row.directCost ?? 0)} + ใบเบิก/ทดรอง/จัดซื้อที่ระบุสายนี้ ${money(row.allocatedCost)})` : ''} · กำไร ${money(row.profit)} · margin ${pct(row.margin)}`,
    row.jobs > 0 && row.revenue > 0
      ? `รายรับเฉลี่ยต่องาน ${money(row.revenue / row.jobs)}`
      : '(ยังคำนวณรายรับเฉลี่ยต่องานไม่ได้)',
    row.error ? `หมายเหตุ: อ่านข้อมูลบางส่วนไม่สำเร็จ (${row.error}) ตัวเลขอาจไม่ครบ` : '',
    '',
    '## รายเดือน',
    table(
      ['เดือน', 'รายรับ', 'ต้นทุน', 'กำไร', 'จำนวนงาน'],
      lineTrend.map((m) => [
        m.label,
        money(m.revenue),
        m.cost == null ? 'ไม่ได้บันทึก' : money(m.cost),
        m.profit == null ? '—' : money(m.profit),
        String(m.jobs ?? 0),
      ])
    ),
  ].filter(Boolean);

  return parts.join('\n');
}

/** prompt ของโหมดการเงิน — เจาะสภาพคล่องและโครงสร้างต้นทุนมากกว่าโหมดภาพรวม */
export function formatFinanceInsight(stats) {
  const { financial, view, months } = stats;
  const s = financial.summary;

  const parts = [
    '# วิเคราะห์การเงิน',
    scopeLine(view, months, financial),
    '',
    '## ยอดรวมช่วงที่ขอ',
    `รายรับ ${money(s.revenue)} · รายจ่าย ${money(s.expense)} · กำไร ${money(s.profit)} · margin ${pct(s.margin)}`,
    `เดือนสุดท้ายของช่วง (${financial.range?.toLabel ?? "เดือนปัจจุบัน"}): รายรับ ${money(s.thisMonth.revenue)} · รายจ่าย ${money(s.thisMonth.expense)} · กำไร ${money(s.thisMonth.profit)} · margin ${pct(s.thisMonth.margin)}`,
    `เทียบกับเดือนก่อนหน้านั้น: รายรับ ${pct(s.change.revenue)} · รายจ่าย ${pct(s.change.expense)} · กำไร ${pct(s.change.profit)}`,
    '',
    '## แนวโน้มรายเดือน (ทุกเดือนที่มีข้อมูล)',
    trendTable(financial.trend, 24),
  ];

  const byCompany = companyTable(financial.companies);
  if (byCompany) parts.push('', '## แยกตามนิติบุคคล', byCompany);

  parts.push(
    '',
    '## โครงสร้างค่าใช้จ่าย',
    categoryTable(financial.byCategory, s.expense),
    `หมวดที่ระบบติดตามทั้งหมด: ${EXPENSE_CATEGORIES.map((c) => c.label).join(' · ')} — หมวดที่ไม่ปรากฏในตารางคือยังไม่มียอดบันทึกไว้`,
    '',
    '## ลูกหนี้และภาระค้างจ่าย',
    cashTable(financial.ar, financial.ap, financial.deposits),
    '',
    '## รายการที่ระบบเตือนไว้แล้ว',
    alertLines(financial.alerts),
    '',
    '## รายรับแยกตามประเภทงาน',
    financial.byBusiness?.length
      ? table(
          ['ประเภท', 'รายรับ'],
          financial.byBusiness.map((b) => [b.label, money(b.value)])
        )
      : '(ยังไม่มีรายรับแยกประเภท)'
  );

  return parts.join('\n');
}

