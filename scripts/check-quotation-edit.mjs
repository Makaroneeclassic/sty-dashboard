/**
 * ตรวจฟีเจอร์แก้ไขใบเสนอราคา + ประวัติการเปลี่ยนแปลง
 *   node scripts/check-quotation-edit.mjs
 *
 * สร้างบัญชีทดสอบขึ้นเองทั้งหมด ไม่พึ่งรหัสผ่านของบัญชีจริงในระบบ
 */

import 'dotenv/config';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import { editability, diffSnapshots, diffItems, snapshotDocument, formatFieldValue } from '../lib/sales-edit.js';

const BASE = process.env.BASE ?? 'http://localhost:3010';
let pass = 0, fail = 0;
const check = (l, ok, d) => {
  if (ok) { pass++; console.log(`  ✓ ${l}`); }
  else { fail++; console.log(`  ✗ ${l}${d ? ` — ${d}` : ''}`); }
};

// ---- 1. กติกาว่าใบไหนแก้ได้ (ไม่แตะฐานข้อมูล) --------------------------------
console.log('\n1) กติกาการแก้ไข');
const rights = { edit: true, issue: true };
check('ใบเสนอราคาร่าง แก้ได้', editability({ docType: 'quotation', status: 'draft', convertedTo: [] }, rights).ok);
check(
  'ใบกำกับภาษี แก้ไม่ได้',
  editability({ docType: 'receipt_tax_invoice', status: 'paid', convertedTo: [] }, rights).ok === false
);
check(
  'ใบที่ยกเลิกแล้ว แก้ไม่ได้',
  editability({ docType: 'quotation', status: 'cancelled', convertedTo: [] }, rights).ok === false
);
check(
  'ใบที่แปลงเป็นใบเสร็จแล้ว แก้ไม่ได้',
  editability({ docType: 'quotation', status: 'converted', convertedTo: [{ id: 'x' }] }, rights).ok === false
);
check(
  'ใบที่ยืนยันแล้ว ต้องมีเหตุผล',
  editability({ docType: 'quotation', status: 'accepted', convertedTo: [] }, rights).needsReason === true
);
check(
  'คนไม่มีสิทธิ์ออกเอกสาร แก้ใบที่ยืนยันแล้วไม่ได้',
  editability({ docType: 'quotation', status: 'accepted', convertedTo: [] }, { edit: true, issue: false }).ok === false
);
check(
  'คนไม่มีสิทธิ์แก้ ทำอะไรไม่ได้',
  editability({ docType: 'quotation', status: 'draft', convertedTo: [] }, { edit: false }).ok === false
);

console.log('\n2) การเทียบก่อน/หลัง');
const before = snapshotDocument(
  { customerName: 'บริษัท ก', grandTotal: 1000, vatMode: 'none', status: 'sent' },
  [{ name: 'ค่ารถตู้', quantity: 1, unitPrice: 1000, lineTotal: 1000 }]
);
const after = snapshotDocument(
  { customerName: 'บริษัท ข', grandTotal: 2500, vatMode: 'none', status: 'sent' },
  [
    { name: 'ค่ารถตู้', quantity: 2, unitPrice: 1000, lineTotal: 2000 },
    { name: 'ค่าทางด่วน', quantity: 1, unitPrice: 500, lineTotal: 500 },
  ]
);
const fieldDiff = diffSnapshots(before, after);
check('จับได้ว่าชื่อลูกค้าเปลี่ยน', fieldDiff.some((c) => c.field === 'customerName'));
check('จับได้ว่ายอดรวมเปลี่ยน', fieldDiff.some((c) => c.field === 'grandTotal'));
check('ช่องที่ไม่เปลี่ยนไม่ขึ้นในประวัติ', !fieldDiff.some((c) => c.field === 'vatMode'));

const itemDiff = diffItems(before.items, after.items);
check('จับได้ว่ารายการเพิ่มจำนวน', itemDiff.some((c) => c.kind === 'changed' && c.name === 'ค่ารถตู้'));
check('จับได้ว่ามีรายการใหม่', itemDiff.some((c) => c.kind === 'added' && c.name === 'ค่าทางด่วน'));
check('สลับลำดับรายการไม่นับว่าแก้', diffItems(after.items, [...after.items].reverse()).length === 0);
check('แสดงยอดเงินในประวัติเป็นบาท', formatFieldValue('grandTotal', 2500).includes('2,500'));
check('ค่าว่างแสดงเป็นขีด', formatFieldValue('customerTaxId', null) === '—');

// ---- 3. ยิงจริงผ่าน API ------------------------------------------------------
console.log('\n3) แก้ไขจริงผ่าน API');

const url = new URL(process.env.DATABASE_URL); url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();

const stamp = Date.now().toString().slice(-6);
const PASSWORD = 'QtEdit2569test';
const hash = await bcrypt.hash(PASSWORD, 10);

await db.query(`DELETE FROM users WHERE email LIKE 'qtedit-%@example.com'`);
const { rows: [company] } = await db.query(
  `SELECT id, "vatRegistered" FROM companies WHERE "isActive" ORDER BY code LIMIT 1`
);

const makeUser = async (role) => {
  const email = `qtedit-${role}-${stamp}@example.com`;
  await db.query(
    `INSERT INTO users (id, "companyId", email, "fullName", role, status, "passwordHash", "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, $2, $3, $4, 'active', $5, now(), now())`,
    [company.id, email, `ทดสอบแก้ใบเสนอราคา (${role})`, role, hash]
  );
  return email;
};

const login = async (email) => {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  if (!r.ok) return null;
  return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};

const adminEmail = await makeUser('admin');
const staffEmail = await makeUser('employee');
const adminCookie = await login(adminEmail);
const staffCookie = await login(staffEmail);

if (!adminCookie || !staffCookie) {
  console.error('เข้าสู่ระบบด้วยบัญชีทดสอบไม่สำเร็จ');
  await db.end();
  process.exitCode = 1;
} else {
  const api = (cookie) => (p, init = {}) =>
    fetch(`${BASE}${p}`, { ...init, headers: { cookie, ...(init.headers ?? {}) } });
  const asAdmin = api(adminCookie);
  const asStaff = api(staffCookie);
  const patch = (cookie) => (p, body) =>
    api(cookie)(p, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const adminPatch = patch(adminCookie);

  const made = [];
  async function makeQuotation(overrides = {}) {
    const res = await asAdmin('/api/sales', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        docType: 'quotation',
        status: 'sent',
        companyId: company.id,
        customerName: `ลูกค้าทดสอบแก้ไข ${stamp}`,
        issueDate: new Date().toISOString().slice(0, 10),
        items: [{ name: 'ค่ารถตู้พร้อมคนขับ', quantity: 1, unitLabel: 'วัน', unitPrice: 2500 }],
        vatMode: 'none',
        vatRate: 0,
        businessLine: 'van',
        ...overrides,
      }),
    });
    const data = await res.json();
    if (!data.document?.id) throw new Error(JSON.stringify(data).slice(0, 300));
    made.push(data.document.id);
    return data.document;
  }

  const editPayload = (doc, extra = {}) => ({
    action: 'update',
    customerName: doc.customerName,
    issueDate: String(doc.issueDate).slice(0, 10),
    vatMode: 'none',
    vatRate: 0,
    items: [{ name: 'ค่ารถตู้พร้อมคนขับ', quantity: 1, unitLabel: 'วัน', unitPrice: 2500 }],
    ...extra,
  });

  // --- 3.1 แก้ใบร่าง/ส่งแล้ว ---
  const doc = await makeQuotation();
  check('ออกใบเสนอราคาทดสอบได้', Boolean(doc.docNumber));

  const edited = await adminPatch(
    `/api/sales/${doc.id}`,
    editPayload(doc, {
      customerName: 'ลูกค้าเปลี่ยนชื่อแล้ว',
      items: [
        { name: 'ค่ารถตู้พร้อมคนขับ', quantity: 2, unitLabel: 'วัน', unitPrice: 2500 },
        { name: 'ค่าทางด่วนและที่จอดรถ', quantity: 1, unitLabel: 'เที่ยว', unitPrice: 300 },
      ],
    })
  );
  const editedBody = await edited.json();
  check('แก้ใบที่ยังไม่ยืนยันได้', edited.status === 200, `HTTP ${edited.status} ${editedBody.error ?? ''}`);
  check('ชื่อลูกค้าถูกเปลี่ยน', editedBody.document?.customerName === 'ลูกค้าเปลี่ยนชื่อแล้ว');
  check('ยอดรวมคำนวณใหม่', Number(editedBody.document?.grandTotal) === 5300, `ได้ ${editedBody.document?.grandTotal}`);
  check('รายการถูกเขียนใหม่ครบ', editedBody.document?.items?.length === 2);
  check('เลขที่เอกสารไม่เปลี่ยน', editedBody.document?.docNumber === doc.docNumber);

  // --- 3.2 ประวัติ ---
  const histRes = await asAdmin(`/api/sales/${doc.id}/history`);
  const hist = (await histRes.json()).history ?? [];
  check('ดึงประวัติได้', histRes.status === 200 && hist.length >= 2, `${hist.length} แถว`);
  const updateRow = hist.find((h) => h.action === 'sales.update');
  check('ประวัติมีรายการ "แก้ไขเอกสาร"', Boolean(updateRow));
  check('ประวัติบอกว่าชื่อลูกค้าเปลี่ยน', Boolean(updateRow?.changes?.some((c) => c.field === 'customerName')));
  check('ประวัติบอกว่ายอดรวมเปลี่ยน', Boolean(updateRow?.changes?.some((c) => c.field === 'grandTotal')));
  check('ประวัติบอกว่ามีรายการใหม่', Boolean(updateRow?.itemChanges?.some((c) => c.kind === 'added')));
  check('ประวัติบอกชื่อคนแก้', Boolean(updateRow?.actor));
  check('ประวัติเรียงใหม่ก่อนเก่า', hist[0]?.action === 'sales.update');
  check('ประวัติมีตอนออกเอกสาร', hist.some((h) => h.action === 'sales.create'));

  // --- 3.3 ตรวจค่าที่กรอกไม่ครบ ---
  const noName = await adminPatch(`/api/sales/${doc.id}`, editPayload(doc, { customerName: '   ' }));
  check('ไม่กรอกชื่อลูกค้า ถูกปฏิเสธ', noName.status === 400, `HTTP ${noName.status}`);
  const noItems = await adminPatch(`/api/sales/${doc.id}`, editPayload(doc, { items: [] }));
  check('ไม่มีรายการเลย ถูกปฏิเสธ', noItems.status === 400, `HTTP ${noItems.status}`);

  // --- 3.4 สิทธิ์ ---
  const staffRes = await fetch(`${BASE}/api/sales/${doc.id}`, {
    method: 'PATCH',
    headers: { cookie: staffCookie, 'content-type': 'application/json' },
    body: JSON.stringify(editPayload(doc)),
  });
  check('พนักงานทั่วไปแก้ไม่ได้', staffRes.status === 403 || staffRes.status === 401, `HTTP ${staffRes.status}`);
  check(
    'พนักงานทั่วไปดูประวัติไม่ได้',
    [401, 403].includes((await fetch(`${BASE}/api/sales/${doc.id}/history`, { headers: { cookie: staffCookie } })).status)
  );

  // --- 3.5 ใบที่ลูกค้ายืนยันแล้ว ต้องมีเหตุผล ---
  const confirmed = await makeQuotation();
  await adminPatch(`/api/sales/${confirmed.id}`, { action: 'confirm', channel: 'ยืนยันทางโทรศัพท์' });

  const noReason = await adminPatch(`/api/sales/${confirmed.id}`, editPayload(confirmed, { customerName: 'แก้โดยไม่บอกเหตุผล' }));
  check('ใบที่ยืนยันแล้ว ถ้าไม่บอกเหตุผลถูกปฏิเสธ', noReason.status === 400, `HTTP ${noReason.status}`);

  const withReason = await adminPatch(
    `/api/sales/${confirmed.id}`,
    editPayload(confirmed, {
      customerName: 'แก้ตามที่ตกลงใหม่',
      reason: 'ลูกค้าขอเพิ่มรถอีก 1 คัน',
      items: [{ name: 'ค่ารถตู้พร้อมคนขับ', quantity: 2, unitLabel: 'วัน', unitPrice: 2500 }],
    })
  );
  check('ใบที่ยืนยันแล้ว บอกเหตุผลแล้วแก้ได้', withReason.status === 200, `HTTP ${withReason.status}`);

  const hist2 = (await (await asAdmin(`/api/sales/${confirmed.id}/history`)).json()).history ?? [];
  check(
    'ประวัติเก็บเหตุผลที่แก้ไว้',
    hist2.some((h) => h.reason === 'ลูกค้าขอเพิ่มรถอีก 1 คัน')
  );
  check('ประวัติมีตอนยืนยันแทนลูกค้า', hist2.some((h) => h.action === 'sales.confirm'));

  // --- 3.6 ลดยอดต่ำกว่าเงินที่รับมาแล้ว ---
  await db.query(`UPDATE sales_documents SET "paidAmount" = 5000 WHERE id = $1`, [confirmed.id]);
  const tooLow = await adminPatch(
    `/api/sales/${confirmed.id}`,
    editPayload(confirmed, {
      reason: 'ลองลดยอด',
      items: [{ name: 'ค่ารถตู้พร้อมคนขับ', quantity: 1, unitLabel: 'วัน', unitPrice: 100 }],
    })
  );
  check('ลดยอดต่ำกว่าเงินที่รับมาแล้ว ถูกปฏิเสธ', tooLow.status === 400, `HTTP ${tooLow.status}`);
  await db.query(`UPDATE sales_documents SET "paidAmount" = 0 WHERE id = $1`, [confirmed.id]);

  // --- 3.7 ใบที่แปลงเป็นใบเสร็จแล้ว / ตัวใบเสร็จเอง ---
  const converted = await makeQuotation();
  await adminPatch(`/api/sales/${converted.id}`, { action: 'confirm' });
  const convertRes = await adminPatch(`/api/sales/${converted.id}`, {
    action: 'convert',
    targetType: company.vatRegistered ? 'receipt_tax_invoice' : 'receipt',
  });
  const receipt = (await convertRes.json()).document;
  if (receipt?.id) made.push(receipt.id);
  check('แปลงใบเสนอราคาเป็นใบเสร็จได้', convertRes.status === 200, `HTTP ${convertRes.status}`);

  const editConverted = await adminPatch(`/api/sales/${converted.id}`, editPayload(converted, { reason: 'ขอแก้' }));
  check('ใบที่แปลงไปแล้ว แก้ไม่ได้', editConverted.status === 403, `HTTP ${editConverted.status}`);

  if (receipt?.id) {
    const editReceipt = await adminPatch(`/api/sales/${receipt.id}`, editPayload(receipt, { reason: 'ขอแก้' }));
    check('ใบเสร็จ/ใบกำกับภาษี แก้ไม่ได้', editReceipt.status === 403, `HTTP ${editReceipt.status}`);
  }

  // --- 3.8 ใบที่ยกเลิกแล้ว ---
  const cancelled = await makeQuotation();
  await db.query(`UPDATE sales_documents SET status = 'cancelled' WHERE id = $1`, [cancelled.id]);
  const editCancelled = await adminPatch(`/api/sales/${cancelled.id}`, editPayload(cancelled, { reason: 'ขอแก้' }));
  check('ใบที่ยกเลิกแล้ว แก้ไม่ได้', editCancelled.status === 403, `HTTP ${editCancelled.status}`);

  // --- 3.9 หน้าจอ ---
  const editPage = await asAdmin(`/sales/${doc.id}/edit`);
  const html = Buffer.from(await editPage.arrayBuffer()).toString('utf8');
  check('หน้าแก้ไขเปิดได้', editPage.status === 200, `HTTP ${editPage.status}`);
  check('หน้าแก้ไขเติมค่าเดิมมาให้', html.includes('ลูกค้าเปลี่ยนชื่อแล้ว'));
  check('หน้าแก้ไขมีปุ่มบันทึกการแก้ไข', html.includes('บันทึกการแก้ไข'));

  const lockedPage = await asAdmin(`/sales/${cancelled.id}/edit`);
  const lockedHtml = Buffer.from(await lockedPage.arrayBuffer()).toString('utf8');
  check('ใบที่แก้ไม่ได้ ขึ้นคำอธิบายแทนฟอร์ม', lockedHtml.includes('แก้ไขเอกสารนี้ไม่ได้'));

  const detailPage = await asAdmin(`/sales/${doc.id}`);
  const detailHtml = Buffer.from(await detailPage.arrayBuffer()).toString('utf8');
  check('หน้าเอกสารมีปุ่มแก้ไข', detailHtml.includes(`/sales/${doc.id}/edit`));
  check('หน้าเอกสารมีแผงประวัติ', detailHtml.includes('ประวัติการเปลี่ยนแปลง'));

  // ---- เก็บกวาด ----
  for (const id of made) {
    await db.query(`DELETE FROM audit_logs WHERE "entityId" = $1`, [id]);
    await db.query(`DELETE FROM sales_documents WHERE id = $1`, [id]);
  }
  await db.query(`DELETE FROM users WHERE email LIKE 'qtedit-%@example.com'`);
  await db.end();

  console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}`);
  process.exitCode = fail === 0 ? 0 : 1;
}
