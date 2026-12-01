/**
 * ตรวจผู้ช่วยร่างใบเสนอราคา
 *   node scripts/check-ai-quotation.mjs
 *
 * ส่วนแรกทดสอบการแกะ JSON โดยไม่เรียกโมเดล ส่วนหลังยิงจริงผ่าน API หนึ่งครั้ง
 */

import 'dotenv/config';
import pg from 'pg';
import {
  parseDraft,
  normaliseDraft,
  draftWarnings,
  buildSystem,
  QUOTATION_PROMPT_EXAMPLE,
} from '../lib/ai/quotation.js';
import { loginAsTestOwner } from './test-login.mjs';

const BASE = process.env.BASE ?? 'http://localhost:3010';

let pass = 0;
let fail = 0;
const check = (label, condition, detail) => {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`);
  }
};

// ---- 1. การแกะคำตอบของโมเดล ---------------------------------------------------
console.log('\n1) แกะ JSON จากคำตอบของโมเดล');
const wrapped = '```json\n{"customerName":"คุณสมชาย","items":[{"name":"รับส่งสนามบิน","quantity":1,"unitPrice":2500}]}\n```';
const fromFence = parseDraft(wrapped);
check('อ่านผ่าน markdown fence ได้', fromFence?.customerName === 'คุณสมชาย', JSON.stringify(fromFence));
check('ยกราคาต่อหน่วยมาถูก', fromFence?.items?.[0]?.unitPrice === 2500);

const chatty = 'นี่คือใบเสนอราคาครับ {"customerName":"บริษัท ก","items":[]} หวังว่าจะช่วยได้';
check('อ่านผ่านประโยคนำหน้าได้', parseDraft(chatty)?.customerName === 'บริษัท ก');
check('คำตอบที่ไม่ใช่ JSON คืน null', parseDraft('ขอโทษครับ ผมทำไม่ได้') === null);

console.log('\n2) ทำความสะอาดค่าที่เพี้ยน');
const dirty = normaliseDraft({
  customerName: '  คุณสมชาย  ',
  items: [
    { name: 'งานดี', quantity: -3, unitPrice: 'ไม่ทราบ' },
    { name: '   ', quantity: 1, unitPrice: 100 },
  ],
  vatMode: 'มั่ว',
  depositPercent: 500,
  validDays: '15',
});
check('ตัดช่องว่างชื่อลูกค้า', dirty.customerName === 'คุณสมชาย');
check('รายการที่ไม่มีชื่อถูกตัดทิ้ง', dirty.items.length === 1, JSON.stringify(dirty.items));
check('จำนวนติดลบกลับเป็นค่าปลอดภัย', dirty.items[0].quantity === 1, dirty.items[0].quantity);
check('ราคาที่ไม่ใช่ตัวเลขกลายเป็น 0', dirty.items[0].unitPrice === 0);
check('vatMode ที่ไม่รู้จักกลายเป็น null', dirty.vatMode === null);
check('มัดจำเกิน 100% ถูกตัดทิ้ง', dirty.depositPercent === null);
check('ยืนราคาเป็นตัวเลข', dirty.validDays === 15);
check('เตือนเรื่องราคาที่ยังไม่มี', draftWarnings(dirty).some((w) => w.includes('ราคา')), JSON.stringify(draftWarnings(dirty)));
check(
  'ไม่เตือนเรื่อง VAT ที่ไม่ได้ระบุ (ใช้ค่าของบริษัท)',
  !draftWarnings(dirty).some((w) => w.includes('VAT')),
  JSON.stringify(draftWarnings(dirty))
);
check(
  'แยกบันทึกภายในออกจากหมายเหตุ',
  normaliseDraft({ notes: 'ลูกค้าเห็น', internalNotes: 'ลูกค้าไม่เห็น' }).internalNotes === 'ลูกค้าไม่เห็น'
);

console.log('\n3) คำสั่งระบบและตัวอย่าง');
const system = buildSystem({
  companies: [
    { code: 'RUSTY', name: 'รัสตี้', vatRegistered: true, vatRate: 7, priceIncludesVat: false, withholdingRate: 3 },
    { code: 'RR3000', name: 'อาร์อาร์ 3000', vatRegistered: false },
  ],
});
check('มีรายชื่อบริษัทให้โมเดลเลือก', system.includes('RUSTY'));
check('สั่งห้ามคิดยอดรวมเอง', system.includes('อย่าคิดยอดรวม'));
check('สั่งห้ามเดา VAT', system.includes('ห้ามเดาเรื่อง VAT'));
check('บอกค่าภาษีของแต่ละบริษัท', system.includes('จด VAT 7%') && system.includes('ไม่จด VAT'), system.slice(-200));
check('บอกให้แยกบันทึกภายใน', system.includes('internalNotes'));
check('ตัวอย่างไม่มีบรรทัด VAT ให้พิมพ์', !/VAT/i.test(QUOTATION_PROMPT_EXAMPLE), QUOTATION_PROMPT_EXAMPLE);
check('ตัวอย่างมีทั้งหมายเหตุและบันทึกภายใน', QUOTATION_PROMPT_EXAMPLE.includes('หมายเหตุ') && QUOTATION_PROMPT_EXAMPLE.includes('บันทึกภายใน'));

// ---- 4. ยิงจริงผ่าน API -------------------------------------------------------
console.log('\n4) เรียกผ่าน API จริง');
const session = await loginAsTestOwner(BASE, { prefix: 'aiquote' });
const cookie = session.cookie;
const api = (p, i = {}) => fetch(`${BASE}${p}`, { ...i, headers: { cookie, ...(i.headers ?? {}) } });
const post = (p, body) =>
  api(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

const empty = await post('/api/sales/ai-draft', { prompt: '   ' });
check('คำสั่งว่างถูกปฏิเสธ', empty.status === 400, `HTTP ${empty.status}`);

const res = await post('/api/sales/ai-draft', {
  prompt: `ลูกค้า คุณสมชาย ใจดี 081-234-5678
รายการ 1. รับส่งสนามบินสุวรรณภูมิ 1 เที่ยว 2500 บาท
2. ค่าล่วงเวลา 2 ชั่วโมง ชั่วโมงละ 300 บาท
vat ไม่รวม
เงื่อนไข ชำระ 50% ก่อนเดินทาง`,
});
const data = await res.json();
check('ร่างสำเร็จ', res.ok, JSON.stringify(data).slice(0, 200));
check('อ่านชื่อลูกค้าได้', (data.draft?.customerName ?? '').includes('สมชาย'), data.draft?.customerName);
check('ได้สองรายการ', data.draft?.items?.length === 2, JSON.stringify(data.draft?.items));
check(
  'ราคาต่อหน่วยตรงกับที่พิมพ์',
  data.draft?.items?.some((i) => Number(i.unitPrice) === 2500) &&
    data.draft?.items?.some((i) => Number(i.unitPrice) === 300),
  JSON.stringify(data.draft?.items)
);
check('อ่านว่าไม่รวม VAT', data.draft?.vatMode === 'exclusive', data.draft?.vatMode);
check('รู้ว่า VAT มาจากคำสั่ง ไม่ใช่ค่าตั้งต้น', data.draft?.vatFromCompany === false, String(data.draft?.vatFromCompany));
check('ผูกกับบริษัทจริง', Boolean(data.draft?.companyId), data.draft?.companyId);

// ---- 4b. ไม่พิมพ์เรื่อง VAT — ต้องได้ค่าจากโปรไฟล์บริษัท ----------------------------
console.log('\n4b) VAT มาจากค่าตั้งต้นของบริษัท');
const url2 = new URL(process.env.DATABASE_URL);
url2.searchParams.delete('sslmode');
const probe = new pg.Client({ connectionString: url2.toString(), ssl: { rejectUnauthorized: false } });
await probe.connect();
const { rows: companies } = await probe.query(
  `SELECT code, name, "vatRegistered", "vatRate", "priceIncludesVat" FROM companies WHERE "isActive" ORDER BY code`
);
await probe.end();

const noVatCompany = companies.find((c) => !c.vatRegistered);
const vatCompany = companies.find((c) => c.vatRegistered);

const plain = await post('/api/sales/ai-draft', {
  prompt: `ลูกค้า คุณสมชาย ใจดี · 081-234-5678 · 99/1 ถ.สุขุมวิท กรุงเทพฯ
รายการ 1. รับ-ส่งสนามบินสุวรรณภูมิ 1 เที่ยว 2,500 บาท
เงื่อนไข ชำระมัดจำ 50%
หมายเหตุ ลูกค้ามีเด็กเล็ก ต้องเตรียมคาร์ซีท
บันทึกภายใน ลูกค้าซีเรียสเรื่องเวลา`,
});
const plainData = await plain.json();
check('ร่างได้โดยไม่ต้องพิมพ์เรื่อง VAT', plain.ok, JSON.stringify(plainData).slice(0, 200));
check('ระบบเติม VAT ให้เอง', plainData.draft?.vatFromCompany === true, String(plainData.draft?.vatFromCompany));
if (vatCompany) {
  check(
    'ใช้อัตราตามโปรไฟล์บริษัท',
    Number(plainData.draft?.vatRate) === Number(vatCompany.vatRate),
    `${plainData.draft?.vatRate} vs ${vatCompany.vatRate}`
  );
}
check('ไม่มีคำเตือนเรื่อง VAT', !(plainData.warnings ?? []).some((w) => w.includes('VAT')), JSON.stringify(plainData.warnings));
check('หมายเหตุถึงลูกค้าถูกอ่าน', /คาร์ซีท/.test(plainData.draft?.notes ?? ''), plainData.draft?.notes);
check(
  'บันทึกภายในไม่หลุดไปอยู่ในหมายเหตุ',
  !/ซีเรียส/.test(plainData.draft?.notes ?? '') && /ซีเรียส|เวลา/.test(plainData.draft?.internalNotes ?? ''),
  `notes=${plainData.draft?.notes} · internal=${plainData.draft?.internalNotes}`
);

if (noVatCompany) {
  const other = await post('/api/sales/ai-draft', {
    prompt: `บริษัทที่เสนอ ${noVatCompany.name}
ลูกค้า คุณสมชาย ใจดี
รายการ 1. รับ-ส่งสนามบินสุวรรณภูมิ 1 เที่ยว 2,500 บาท`,
  });
  const otherData = await other.json();
  check(`เลือกบริษัท ${noVatCompany.code} ตามที่พิมพ์`, otherData.draft?.companyCode === noVatCompany.code, otherData.draft?.companyCode);
  check('บริษัทที่ไม่จด VAT ได้ร่างแบบไม่มี VAT', otherData.draft?.vatMode === 'none', otherData.draft?.vatMode);
}

// ---- 5. สร้างเอกสารจากร่าง ------------------------------------------------------
if (data.draft?.items?.length) {
  const createRes = await post('/api/sales', {
    docType: 'quotation',
    status: 'draft',
    companyId: data.draft.companyId,
    customerName: data.draft.customerName,
    issueDate: new Date().toISOString().slice(0, 10),
    items: data.draft.items,
    vatMode: data.draft.vatMode,
    vatRate: data.draft.vatRate,
  });
  const created = await createRes.json();
  check('สร้างเอกสารจากร่างได้', createRes.ok, JSON.stringify(created).slice(0, 160));
  check('เอกสารเป็นสถานะร่าง', created.document?.status === 'draft', created.document?.status);

  if (created.document?.id) {
    const url = new URL(process.env.DATABASE_URL);
    url.searchParams.delete('sslmode');
    const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
    await db.connect();
    await db.query(`DELETE FROM sales_document_items WHERE "documentId" = $1`, [created.document.id]);
    await db.query(`DELETE FROM sales_documents WHERE id = $1`, [created.document.id]);
    await db.end();
  }
}

await session.cleanup();

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
