/**
 * หนังสือรับรองการหักภาษี ณ ที่จ่าย (50 ทวิ) — ค่าคงที่และตัวช่วยที่ใช้ได้ทั้งเบราว์เซอร์และเซิร์ฟเวอร์
 * (ตัวพิมพ์ลงฟอร์มทางการอยู่ที่ lib/wht-certificate-pdf.js · ห้าม import prisma ในไฟล์นี้)
 */

/** แบบที่ยื่น — ช่องติ๊ก "ลำดับที่ในแบบ" บนฟอร์ม */
export const WHT_FORMS = {
  pnd1a: { label: 'ภ.ง.ด.1ก', field: 'chk1' },
  pnd1a_special: { label: 'ภ.ง.ด.1ก พิเศษ', field: 'chk2' },
  pnd2: { label: 'ภ.ง.ด.2', field: 'chk3' },
  pnd3: { label: 'ภ.ง.ด.3 (บุคคลธรรมดา)', field: 'chk4' },
  pnd2a: { label: 'ภ.ง.ด.2ก', field: 'chk5' },
  pnd3a: { label: 'ภ.ง.ด.3ก', field: 'chk6' },
  pnd53: { label: 'ภ.ง.ด.53 (นิติบุคคล)', field: 'chk7' },
};

/**
 * ประเภทเงินได้ที่ระบบรองรับ — แถวบนฟอร์ม (ชื่อช่อง pay/tax/date ของ PDF ทางการ)
 * ปันผล (4ข) ไม่อยู่ในรายการ — ระบบนี้ไม่มีการจ่ายปันผล
 */
export const WHT_CATEGORIES = {
  '40(1)': { label: '1. เงินเดือน ค่าจ้าง เบี้ยเลี้ยง โบนัส ฯลฯ ตามมาตรา 40 (1)', pay: 'pay1.0', tax: 'tax1.0', date: 'date1' },
  '40(2)': { label: '2. ค่าธรรมเนียม ค่านายหน้า ฯลฯ ตามมาตรา 40 (2)', pay: 'pay1.1', tax: 'tax1.1', date: 'date2' },
  '40(3)': { label: '3. ค่าแห่งลิขสิทธิ์ ฯลฯ ตามมาตรา 40 (3)', pay: 'pay1.2', tax: 'tax1.2', date: 'date3' },
  '40(4)a': { label: '4. (ก) ดอกเบี้ย ฯลฯ ตามมาตรา 40 (4) (ก)', pay: 'pay1.3', tax: 'tax1.3', date: 'date4' },
  5: {
    label: '5. ค่าจ้างทำของ ค่าบริการ ค่าเช่า ค่าขนส่ง ค่าโฆษณา รางวัล ฯลฯ (ตามคำสั่งกรมสรรพากร มาตรา 3 เตรส)',
    pay: 'pay1.13.0',
    tax: 'tax1.13.0',
    date: 'date14.0',
  },
  6: { label: '6. อื่น ๆ (ระบุ)', pay: 'pay1.13.1', tax: 'tax1.13.1', date: 'date14.1', spec: 'spec3' },
};

export const WHT_CONDITIONS = {
  withhold: { label: 'หัก ณ ที่จ่าย', field: 'chk8' },
  always: { label: 'ออกให้ตลอดไป', field: 'chk9' },
  once: { label: 'ออกให้ครั้งเดียว', field: 'chk10' },
  other: { label: 'อื่น ๆ', field: 'chk11' },
};

export const WHT_DIRECTION = {
  issued: 'บริษัทเป็นผู้หัก',
  customer_draft: 'ร่างให้ลูกค้า',
};

export const WHT_SOURCES = {
  commission: 'ค่าคอมเซลภายนอก',
  expense: 'เบิกจ่าย',
  advance_item: 'เงินทดรองจ่าย',
  sales_document: 'เอกสารขาย (ลูกค้าหัก)',
  manual: 'ออกเอง',
};

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** ตรวจ/รวมรายการ — ประเภทเดียวกันรวมเป็นแถวเดียว (ฟอร์มมีแถวละประเภท) · สตริง = ข้อความผิดพลาด */
export function normaliseWhtLines(input) {
  if (!Array.isArray(input) || input.length === 0) return 'กรุณาระบุรายการเงินได้อย่างน้อย 1 รายการ';
  const byCat = new Map();
  for (const raw of input) {
    const category = String(raw?.category ?? '');
    if (!WHT_CATEGORIES[category]) return 'ประเภทเงินได้ไม่ถูกต้อง';
    const amount = Number(raw?.amount);
    const tax = Number(raw?.tax);
    if (!Number.isFinite(amount) || amount <= 0) return 'จำนวนเงินที่จ่ายต้องมากกว่า 0';
    if (!Number.isFinite(tax) || tax < 0 || tax > amount) return 'ภาษีที่หักไม่ถูกต้อง';
    const prev = byCat.get(category);
    byCat.set(category, {
      category,
      note: String(raw?.note ?? prev?.note ?? '').trim().slice(0, 120),
      payDate: String(raw?.payDate ?? prev?.payDate ?? '').trim().slice(0, 40),
      amount: r2((prev?.amount ?? 0) + amount),
      tax: r2((prev?.tax ?? 0) + tax),
    });
  }
  const lines = [...byCat.values()];
  if (lines.some((l) => l.category === '6' && !l.note)) return 'ประเภท "อื่น ๆ" ต้องระบุว่าเป็นเงินได้อะไร';
  return {
    lines,
    totalAmount: r2(lines.reduce((s, l) => s + l.amount, 0)),
    totalTax: r2(lines.reduce((s, l) => s + l.tax, 0)),
  };
}

/** เลข 13 หลักในรูปแบบช่องของฟอร์ม X-XXXX-XXXXX-XX-X */
export function formatTaxId13(id) {
  const d = String(id ?? '').replace(/\D/g, '');
  if (d.length !== 13) return d;
  return `${d[0]}-${d.slice(1, 5)}-${d.slice(5, 10)}-${d.slice(10, 12)}-${d[12]}`;
}

/** วันที่ "15/11/2569" (พ.ศ.) จาก "YYYY-MM-DD" หรือ Date */
export function thaiShortDate(value) {
  if (!value) return '';
  const d = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : new Date(new Date(value).getTime() + 7 * 3600_000);
  return `${d.getUTCDate()}/${d.getUTCMonth() + 1}/${d.getUTCFullYear() + 543}`;
}

/** แบบยื่นที่ควรใช้ — บุคคลธรรมดา = ภ.ง.ด.3 · นิติบุคคล = ภ.ง.ด.53 */
export function suggestForm(payeeIsIndividual) {
  return payeeIsIndividual ? 'pnd3' : 'pnd53';
}
