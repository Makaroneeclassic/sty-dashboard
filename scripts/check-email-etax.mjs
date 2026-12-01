/**
 * ตรวจการส่งเอกสารทางอีเมล และไฟล์ e-Tax Invoice (XML)
 *   node scripts/check-email-etax.mjs
 */

import 'dotenv/config';
import { TEST_OWNER, TEST_STAFF } from './test-accounts.mjs';
import pg from 'pg';
import { buildEtaxXml, canIssueEtax, etaxFileName, ETAX_TYPE_CODE } from '../lib/etax.js';
import { isEmail, documentEmail } from '../lib/mailer.js';

const BASE = process.env.BASE ?? 'http://localhost:3010';
let pass = 0, fail = 0;
const check = (l, ok, d) => { if (ok) { pass++; console.log(`  ✓ ${l}`); } else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); } };

// ---- 1. ตัวสร้าง XML (ไม่แตะฐานข้อมูล) -------------------------------------------
console.log('\n1) ไฟล์ e-Tax (XML)');
const company = {
  name: 'บริษัท ทดสอบ จำกัด',
  legalName: 'บริษัท ทดสอบ จำกัด',
  taxId: '0105561000001',
  branchCode: '00000',
  addressLine: '99/1 ถ.สุขุมวิท',
  province: 'กรุงเทพฯ',
  postalCode: '10110',
  vatRegistered: true,
};
const doc = {
  docType: 'receipt_tax_invoice',
  docNumber: 'TIV-2569-0001',
  issueDate: '2026-08-25',
  customerName: 'บริษัท ลูกค้า จำกัด',
  customerTaxId: '0105562000002',
  customerBranch: 'สำนักงานใหญ่',
  customerAddress: '1 ถ.พระราม 4 กรุงเทพฯ',
  subtotal: 10000,
  discountAmount: 0,
  vatBase: 10000,
  vatRate: 7,
  vatAmount: 700,
  grandTotal: 10700,
  items: [
    { name: 'ค่าบริการรถตู้ <VIP>', quantity: 2, unitLabel: 'วัน', unitPrice: 5000, lineTotal: 10000 },
  ],
};

const xml = buildEtaxXml(doc, company);
check('ขึ้นต้นด้วยประกาศ XML', xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
check('มีเลขที่เอกสาร', xml.includes('<ID>TIV-2569-0001</ID>'));
check('รหัสประเภทเอกสารถูกต้อง', xml.includes(`<TypeCode>${ETAX_TYPE_CODE.receipt_tax_invoice}</TypeCode>`));
check('มีเลขผู้เสียภาษีผู้ขายและผู้ซื้อ', xml.includes('0105561000001') && xml.includes('0105562000002'));
check('ยอดเงินเป็นทศนิยม 2 ตำแหน่ง', xml.includes('<GrandTotalAmount currencyID="THB">10700.00</GrandTotalAmount>'));
check('ฐานภาษีและ VAT ตรง', xml.includes('10000.00') && xml.includes('700.00'));
check('วันที่เป็น ค.ศ. แบบ ISO', xml.includes('<IssueDateTime>2026-08-25T00:00:00</IssueDateTime>'));
check('อักขระพิเศษในชื่อรายการถูก escape', xml.includes('&lt;VIP&gt;') && !xml.includes('<VIP>'));
check('ตั้งชื่อไฟล์ตามเลขผู้เสียภาษี', etaxFileName(doc, company) === '0105561000001-TIV-2569-0001.xml');

check('ใบเสนอราคาออก e-Tax ไม่ได้', canIssueEtax({ ...doc, docType: 'quotation' }, company).ok === false);
check('บริษัทที่ไม่จด VAT ออกไม่ได้', canIssueEtax(doc, { ...company, vatRegistered: false }).ok === false);
check('ไม่มีเลขผู้เสียภาษีลูกค้า ออกไม่ได้', canIssueEtax({ ...doc, customerTaxId: null }, company).ok === false);
check('ครบเงื่อนไขแล้วออกได้', canIssueEtax(doc, company).ok === true);

console.log('\n2) ตัวช่วยอีเมล');
check('ตรวจรูปแบบอีเมลได้', isEmail('a@b.co') && !isEmail('ไม่ใช่อีเมล') && !isEmail('a@b'));
const mail = documentEmail({
  docTypeLabel: 'ใบเสนอราคา',
  docNumber: 'QT-2569-0001',
  companyName: 'ทดสอบ',
  customerName: 'คุณ <สมชาย>',
  total: '฿10,700.00',
  link: 'https://example.com/q/abc',
});
check('หัวเรื่องมีเลขที่เอกสาร', mail.subject.includes('QT-2569-0001'));
check('เนื้ออีเมลมีลิงก์', mail.html.includes('https://example.com/q/abc'));
check('ชื่อลูกค้าถูก escape กัน HTML แปลกปลอม', mail.html.includes('&lt;สมชาย&gt;'));

// ---- 3. ยิงจริงผ่าน API -----------------------------------------------------------
console.log('\n3) เรียกผ่าน API');
const login = async (email, password) => {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }),
  });
  if (!r.ok) return null;
  return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};
const owner = await login(process.env.ADMIN_EMAIL ?? TEST_OWNER.email, process.env.ADMIN_PASSWORD ?? TEST_OWNER.password);
if (!owner) { console.error('เข้าสู่ระบบไม่สำเร็จ'); process.exit(1); }
const api = (p, i = {}) => fetch(`${BASE}${p}`, { ...i, headers: { cookie: owner, ...(i.headers ?? {}) } });
const post = (p, body) => api(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

const url = new URL(process.env.DATABASE_URL); url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();
const { rows: [me] } = await db.query(`SELECT "companyId" FROM users WHERE email = '${TEST_OWNER.email}'`);
const { rows: [comp] } = await db.query(`SELECT "vatRegistered", "taxId" FROM companies WHERE id = $1`, [me.companyId]);

const stamp = Date.now().toString().slice(-6);
const made = [];

const receipt = await post('/api/sales', {
  docType: comp.vatRegistered ? 'receipt_tax_invoice' : 'receipt',
  status: 'draft',
  companyId: me.companyId,
  customerName: `ลูกค้าอีเมล ${stamp}`,
  customerTaxId: '0105562000002',
  customerBranch: 'สำนักงานใหญ่',
  issueDate: new Date().toISOString().slice(0, 10),
  items: [{ name: 'งานทดสอบ', quantity: 1, unitLabel: 'งาน', unitPrice: 10000 }],
  vatMode: comp.vatRegistered ? 'exclusive' : 'none',
  vatRate: comp.vatRegistered ? 7 : 0,
});
const receiptData = await receipt.json();
check('สร้างเอกสารทดสอบได้', receipt.status === 201, JSON.stringify(receiptData).slice(0, 160));
const docId = receiptData.document?.id;
if (docId) made.push(docId);

const etax = await api(`/api/sales/${docId}/etax`);
if (comp.vatRegistered && comp.taxId) {
  const text = etax.ok ? await etax.text() : (await etax.json()).error;
  check('ดาวน์โหลดไฟล์ e-Tax ได้', etax.ok, `HTTP ${etax.status} ${String(text).slice(0, 120)}`);
  check('ชนิดไฟล์เป็น XML', (etax.headers.get('content-type') ?? '').includes('xml'));
  check('ตั้งค่าให้ดาวน์โหลดเป็นไฟล์', (etax.headers.get('content-disposition') ?? '').includes('attachment'));
  if (etax.ok) check('เนื้อไฟล์มีเลขที่เอกสารจริง', text.includes(receiptData.document.docNumber));
} else {
  check('บริษัทยังไม่พร้อมออก e-Tax แล้วบอกเหตุผล', etax.status === 400, `HTTP ${etax.status}`);
}

const quotation = await post('/api/sales', {
  docType: 'quotation',
  status: 'draft',
  companyId: me.companyId,
  customerName: `ลูกค้าใบเสนอ ${stamp}`,
  issueDate: new Date().toISOString().slice(0, 10),
  items: [{ name: 'งานทดสอบ', quantity: 1, unitLabel: 'งาน', unitPrice: 1000 }],
  vatMode: 'none',
  vatRate: 0,
});
const quotationData = await quotation.json();
if (quotationData.document?.id) made.push(quotationData.document.id);
const quoteEtax = await api(`/api/sales/${quotationData.document.id}/etax`);
check('ใบเสนอราคาขอไฟล์ e-Tax ไม่ได้', quoteEtax.status === 400, `HTTP ${quoteEtax.status}`);

const statusRes = await (await api(`/api/sales/${docId}/email`)).json();
check('บอกสถานะการตั้งค่าอีเมลได้', typeof statusRes.mailer?.ready === 'boolean', JSON.stringify(statusRes).slice(0, 120));

const badAddress = await post(`/api/sales/${docId}/email`, { to: 'ไม่ใช่อีเมล' });
check(
  statusRes.mailer.ready ? 'อีเมลผิดรูปแบบ ถูกปฏิเสธ' : 'ยังไม่ตั้งค่าอีเมล ระบบบอกวิธีตั้ง',
  statusRes.mailer.ready ? badAddress.status === 400 : badAddress.status === 503,
  `HTTP ${badAddress.status} ${JSON.stringify(await badAddress.json()).slice(0, 140)}`
);

const page = await (await api(`/sales/${docId}`)).text();
check('หน้าเอกสารมีปุ่มส่งอีเมล', page.includes('ส่งอีเมลให้ลูกค้า'));
if (comp.vatRegistered) check('หน้าเอกสารมีปุ่มไฟล์ e-Tax', page.includes('ไฟล์ e-Tax'));

// ---- เก็บกวาด -----------------------------------------------------------------------
if (made.length) {
  await db.query(`DELETE FROM sales_document_items WHERE "documentId" = ANY($1::uuid[])`, [made]);
  await db.query(`DELETE FROM sales_documents WHERE id = ANY($1::uuid[])`, [made]);
}
await db.end();

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
