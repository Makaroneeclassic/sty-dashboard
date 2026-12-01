/**
 * ตรวจวงจรใบเสนอราคา — ยืนยัน → รับมัดจำ → รับยอดที่เหลือ → ออกใบเสร็จอัตโนมัติ
 *   node scripts/check-sales-flow.mjs
 */

import 'dotenv/config';
import pg from 'pg';
import { paymentSummary, suggestNextPayment, validatePayment, buildTimeline } from '../lib/sales-timeline.js';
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

// ---- 1. ตรรกะล้วน ----------------------------------------------------------------
console.log('\n1) การคิดยอดชำระ');
const half = paymentSummary(1000, [{ amount: 500 }]);
check('คิดยอดคงเหลือถูก', half.outstanding === 500 && half.percent === 50, JSON.stringify(half));
check('ยังไม่ครบ', half.fullyPaid === false);

const full = paymentSummary(1000, [{ amount: 500 }, { amount: 500 }]);
check('รับครบแล้วรู้ว่าครบ', full.fullyPaid === true && full.outstanding === 0, JSON.stringify(full));

const rounding = paymentSummary(3745.5, [{ amount: 1872.75 }, { amount: 1872.75 }]);
check('เศษสตางค์ไม่ทำให้ยอดเพี้ยน', rounding.fullyPaid === true, JSON.stringify(rounding));

check('จ่ายเกินถูกจับได้', paymentSummary(100, [{ amount: 150 }]).overpaid === true);

console.log('\n2) ยอดที่แนะนำของงวดถัดไป');
const firstSuggestion = suggestNextPayment({ netPayable: 10000, depositAmount: 5000, depositPercent: 50 }, []);
check('งวดแรกเสนอมัดจำตามเอกสาร', firstSuggestion.amount === 5000 && firstSuggestion.kind === 'deposit', JSON.stringify(firstSuggestion));

const secondSuggestion = suggestNextPayment({ netPayable: 10000, depositAmount: 5000 }, [{ amount: 5000 }]);
check('งวดถัดไปเสนอยอดคงเหลือ', secondSuggestion.amount === 5000 && secondSuggestion.kind === 'balance', JSON.stringify(secondSuggestion));

check('เก็บครบแล้วไม่เสนออะไรอีก', suggestNextPayment({ netPayable: 100 }, [{ amount: 100 }]) === null);

console.log('\n3) การตรวจก่อนบันทึกรับเงิน');
check('ยอดเป็นศูนย์ ไม่ผ่าน', validatePayment({ amount: 0 }, { outstanding: 100 }) != null);
check('ยอดเกินคงเหลือ ไม่ผ่าน', validatePayment({ amount: 200 }, { outstanding: 100 }) != null);
check('ยอดพอดีคงเหลือ ผ่าน', validatePayment({ amount: 100 }, { outstanding: 100 }) === null);
check('ประเภทมั่ว ไม่ผ่าน', validatePayment({ amount: 10, kind: 'มั่ว' }, { outstanding: 100 }) != null);

console.log('\n4) ไทม์ไลน์');
const events = buildTimeline(
  {
    createdAt: '2026-08-01T03:00:00.000Z',
    sentAt: '2026-08-02T03:00:00.000Z',
    viewedAt: '2026-08-03T03:00:00.000Z',
    acceptedAt: '2026-08-04T03:00:00.000Z',
    acceptedByName: 'คุณสมชาย',
    netPayable: 1000,
    convertedTo: [{ id: 'x', docNumber: 'RC-0001', issueDate: '2026-08-06T03:00:00.000Z' }],
  },
  [
    { id: 'p1', kind: 'deposit', amount: 500, percent: 50, paidAt: '2026-08-05T03:00:00.000Z' },
    { id: 'p2', kind: 'balance', amount: 500, paidAt: '2026-08-06T02:00:00.000Z' },
  ]
);
check('เรียงตามเวลาจากเก่าไปใหม่', events.every((e, i) => i === 0 || new Date(events[i - 1].at) <= new Date(e.at)));
check('มีเหตุการณ์ครบทุกขั้น', events.length === 8, `${events.length} เหตุการณ์: ${events.map((e) => e.key).join(', ')}`);
check('มีขั้นชำระครบ', events.some((e) => e.key === 'fully-paid'));
check('มีขั้นออกใบเสร็จพร้อมลิงก์', events.some((e) => e.key.startsWith('converted-') && e.href));

// ---- 5. ผ่าน API จริง -------------------------------------------------------------
console.log('\n5) วงจรจริงผ่าน API');
const session = await loginAsTestOwner(BASE, { prefix: 'salesflow' });
const cookie = session.cookie;
const api = (p, i = {}) => fetch(`${BASE}${p}`, { ...i, headers: { cookie, ...(i.headers ?? {}) } });
const json = (method) => (p, body) =>
  api(p, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const post = json('POST');
const patch = json('PATCH');

const quotationRes = await post('/api/sales', {
  docType: 'quotation',
  customerName: `ลูกค้าทดสอบวงจรขาย ${Date.now().toString().slice(-6)}`,
  issueDate: new Date().toISOString().slice(0, 10),
  depositPercent: 50,
  items: [{ name: 'ค่าบริการรถตู้ 2 วัน', quantity: 1, unitPrice: 10000 }],
});
const quotation = (await quotationRes.json()).document;
check('สร้างใบเสนอราคาได้', quotationRes.ok, JSON.stringify(quotation ?? {}).slice(0, 160));

const netPayable = Number(quotation.netPayable);

// ยังไม่ยืนยันก็บันทึกรับเงินได้ (ของจริงมัดจำมาก่อนเซ็นก็มี) แต่ต้องยืนยันได้ด้วย
const confirmRes = await patch(`/api/sales/${quotation.id}`, {
  action: 'confirm',
  acceptedByName: 'คุณสมชาย',
  channel: 'โทรศัพท์',
  note: 'ตกลงทางโทรศัพท์',
});
const confirmed = (await confirmRes.json()).document;
check('ยืนยันใบเสนอราคาได้', confirmRes.ok && confirmed?.status === 'accepted', JSON.stringify(confirmed ?? {}).slice(0, 160));
check('บันทึกชื่อผู้ยืนยัน', confirmed?.acceptedByName === 'คุณสมชาย', confirmed?.acceptedByName);
check('บันทึกช่องทางที่ยืนยัน', (confirmed?.acceptedNote ?? '').includes('โทรศัพท์'), confirmed?.acceptedNote);

const twice = await patch(`/api/sales/${quotation.id}`, { action: 'confirm' });
check('ยืนยันซ้ำไม่ได้', twice.status === 400, `HTTP ${twice.status}`);

console.log('\n6) รับมัดจำและยอดคงเหลือ');
const tooMuch = await post(`/api/sales/${quotation.id}/payments`, { amount: netPayable * 2 });
check('รับเกินยอดคงเหลือ ถูกปฏิเสธ', tooMuch.status === 400, `HTTP ${tooMuch.status}`);

const deposit = netPayable / 2;
const depositRes = await post(`/api/sales/${quotation.id}/payments`, {
  amount: deposit,
  kind: 'deposit',
  percent: 50,
  method: 'transfer',
  reference: 'TRX-001',
  slipKey: 'company/x/receipt/slip.png',
  slipName: 'slip.png',
});
const depositData = await depositRes.json();
check('บันทึกมัดจำ 50% ได้', depositRes.status === 201, JSON.stringify(depositData).slice(0, 160));
check('ยอดคงเหลือลดลงถูกต้อง', Math.abs(depositData.summary?.outstanding - deposit) < 0.01, depositData.summary?.outstanding);
check('ยังไม่ออกใบเสร็จตอนรับแค่มัดจำ', !depositData.issued, JSON.stringify(depositData.issued ?? null));

const afterDeposit = await (await api(`/api/sales/${quotation.id}`)).json();
check('ยอดที่ชำระบนเอกสารตรงกับผลรวมงวด', Math.abs(Number(afterDeposit.document?.paidAmount) - deposit) < 0.01, afterDeposit.document?.paidAmount);

const balanceRes = await post(`/api/sales/${quotation.id}/payments`, {
  amount: deposit,
  kind: 'balance',
  method: 'cash',
});
const balanceData = await balanceRes.json();
check('บันทึกยอดคงเหลือได้', balanceRes.status === 201, JSON.stringify(balanceData).slice(0, 160));
check('รู้ว่าชำระครบแล้ว', balanceData.summary?.fullyPaid === true, JSON.stringify(balanceData.summary));
check('ออกใบเสร็จให้อัตโนมัติ', Boolean(balanceData.issued?.docNumber), JSON.stringify(balanceData.issued ?? null));
check('ใบที่ออกมีสถานะชำระครบ', balanceData.issued?.status === 'paid', balanceData.issued?.status);
check(
  'ยอดที่ชำระถูกยกไปใบเสร็จด้วย',
  Math.abs(Number(balanceData.issued?.paidAmount) - netPayable) < 0.01,
  balanceData.issued?.paidAmount
);

const afterAll = await (await api(`/api/sales/${quotation.id}`)).json();
check('ใบเสนอราคาเปลี่ยนเป็นแปลงแล้ว', afterAll.document?.status === 'converted', afterAll.document?.status);

const afterIssued = await post(`/api/sales/${quotation.id}/payments`, { amount: 1 });
check('รับเงินเพิ่มหลังครบแล้ว ถูกปฏิเสธ', afterIssued.status === 400, `HTTP ${afterIssued.status}`);

// ใบเสร็จที่แปลงมาไม่มีแถวรับเงินของตัวเอง — หน้าใบต้องยืมของใบต้นทางมาแสดง
// ไม่งั้นจะขึ้นว่า "เก็บแล้ว ฿0" ทั้งที่เก็บครบไปแล้ว
const issuedPage = await api(`/sales/${balanceData.issued.id}`);
const issuedHtml = await issuedPage.text();
// ดูเฉพาะข้อความช่วงสั้น ๆ หลังคำว่า "เก็บแล้ว" — ทั้งหน้ามี ฿0.00 ของช่องอื่น
// (ส่วนลด, หัก ณ ที่จ่าย) ซึ่งไม่เกี่ยวกับยอดที่เก็บได้
const collected = (issuedHtml.replace(/<[^>]+>/g, ' ').match(/เก็บแล้ว\s*฿[\d,.]+/) ?? [''])[0];
check(
  'หน้าใบเสร็จแสดงยอดที่เก็บได้จริง ไม่ใช่ศูนย์',
  issuedHtml.includes('ชำระครบแล้ว') && collected.includes(String(netPayable.toLocaleString('en-US', { minimumFractionDigits: 2 }))),
  collected || '(ไม่พบข้อความ)'
);
check(
  'บอกว่าบันทึกรับเงินอยู่ที่ใบต้นทาง',
  issuedHtml.includes('บันทึกการรับเงินอยู่ที่ใบเสนอราคาต้นทาง')
);

const deleteAfterIssue = await api(
  `/api/sales/${quotation.id}/payments?paymentId=${depositData.payment.id}`,
  { method: 'DELETE' }
);
check('ลบงวดหลังออกใบเสร็จแล้ว ไม่ได้', deleteAfterIssue.status === 400, `HTTP ${deleteAfterIssue.status}`);

// ---- 7. เก็บกวาด ------------------------------------------------------------------
const url = new URL(process.env.DATABASE_URL);
url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();
const ids = [quotation.id, balanceData.issued?.id].filter(Boolean);
await db.query(`DELETE FROM sales_payments WHERE "documentId" = ANY($1::uuid[])`, [ids]);
await db.query(`DELETE FROM sales_document_items WHERE "documentId" = ANY($1::uuid[])`, [ids]);
await db.query(`UPDATE sales_documents SET "convertedFromId" = NULL WHERE "convertedFromId" = ANY($1::uuid[])`, [ids]);
await db.query(`DELETE FROM sales_documents WHERE id = ANY($1::uuid[])`, [ids]);
await db.end();
await session.cleanup();

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
