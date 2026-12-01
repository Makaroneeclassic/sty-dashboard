/**
 * GET /api/accounting/archive?month=YYYY-MM | from=&to= [&cats=sales,expenses,…]
 *
 * ไฟล์ ZIP ชุดเดียวที่ผู้ตรวจบัญชีต้องการ: ทะเบียนทุกหมวด (CSV) + สรุปบัญชี +
 * รายการที่ต้องตรวจ + ตัวเอกสารทุกใบเป็น PDF (ใบแจ้งหนี้/ใบกำกับภาษี ใบเบิก
 * ใบเงินทดรอง ใบขอซื้อ สรุปเงินเดือน) + ไฟล์แนบจริงทุกใบ แยกโฟลเดอร์ตามหมวด
 *
 * ทำไมต้องมี: เดิมผู้ตรวจต้องเปิดใบเบิกทีละใบเพื่อกดดูใบเสร็จ งานตรวจหนึ่งเดือน
 * จึงเป็นการคลิกหลายร้อยครั้ง และไม่มีทางรู้ว่าดูครบหรือยัง
 *
 * สตรีมออกทีละไฟล์ ไม่ประกอบทั้งก้อนในหน่วยความจำ — เดือนที่มีใบเสร็จหลายร้อยรูป
 * รวมกันเป็นหลักร้อย MB ได้ง่าย
 *
 * สิทธิ์สองชั้น: accounting.view เพื่อเข้าปลายทาง และสิทธิ์ของแต่ละหมวด
 * (loadAccounting ข้ามหมวดที่ไม่มีสิทธิ์เอง) — เส้นทางนี้ห้ามเป็นทางลัดไปหาข้อมูล
 * ที่หน้าปกติไม่ให้เห็น
 */

import { authorize } from '@/lib/session';
import { readLocal, storageMode, resolveDownloadUrl } from '@/lib/storage';
import { toCsv } from '@/lib/csv';
import { writeAudit } from '@/lib/audit';
import { routeError } from '@/lib/json';
import { createZipWriter } from '@/lib/zip';
import { parseAccountingRange, parseCategories, ACCOUNTING_CATEGORIES } from '@/lib/accounting-shared';
import {
  allowedCategories,
  loadAccounting,
  summarise,
  findIssues,
  registers,
  attachments,
  documentEntries,
} from '@/lib/accounting';
import { renderAccountingDocument } from '@/lib/accounting-docs';

/** เพดานต่อครั้ง — เกินนี้ให้แบ่งช่วงหรือแบ่งหมวด (ไม่ทำ ZIP64) */
const MAX_FILES = 5000;
const MAX_BYTES = 1.5 * 1024 ** 3;
/** โหลดไฟล์จาก R2 พร้อมกันทีละกี่ไฟล์ — มากกว่านี้ไม่ได้เร็วขึ้นแต่กินหน่วยความจำ */
const CONCURRENCY = 4;

export const maxDuration = 300;

export async function GET(request) {
  const { session, response } = await authorize(request, 'accounting.view');
  if (response) return response;

  try {
    const sp = new URL(request.url).searchParams;
    const range = parseAccountingRange(sp);
    const allowed = allowedCategories(session).map((c) => c.key);
    const categories = parseCategories(sp.get('cats')).filter((k) => allowed.includes(k));

    const data = await loadAccounting(session, range, categories);
    const summary = summarise(data);
    const issues = findIssues(data, { limit: Infinity });
    const files = attachments(data);
    const docs = documentEntries(data);
    // เลขบัตรประชาชนบนใบเบิกเปิดเต็มเฉพาะเมื่อขอหมวดสำเนาบัตร (ข้อมูลส่วนบุคคล)
    const showPersonal = categories.includes('payee_ids');
    const regs = registers(data).filter((r) => categories.includes(r.category));
    const folderOf = Object.fromEntries(ACCOUNTING_CATEGORIES.map((c) => [c.key, c.folder]));

    await writeAudit({
      session,
      action: 'accounting.archive',
      entityType: 'export',
      after: { range: `${range.from}..${range.to}`, categories, documents: docs.length, files: files.length },
      request,
    }).catch(() => {});

    const zip = createZipWriter();
    const skipped = [];
    // ตัวเอกสารก่อน แล้วไฟล์แนบ — ใบเดียวกันยังเรียงติดกันเพราะชื่อขึ้นต้นด้วยเลขที่เดียวกัน
    const queue = [...docs, ...files];

    /**
     * pull ทีละชุด — สตรีมขอข้อมูลเพิ่มเมื่อผู้ดาวน์โหลดรับชุดก่อนไปแล้วเท่านั้น
     * ถ้าโหลดทั้งหมดใน start() ไฟล์จาก R2 จะกองอยู่ในหน่วยความจำเมื่อเน็ตฝั่งผู้รับช้า
     */
    let headerSent = false;
    const stream = new ReadableStream(
      {
        async pull(controller) {
          try {
            if (!headerSent) {
              headerSent = true;
              controller.enqueue(zip.file('00-สรุปบัญชี.csv', summaryCsv(range, summary)));
              controller.enqueue(zip.file('00-รายการที่ต้องตรวจ.csv', issuesCsv(issues)));
              for (const reg of regs) {
                controller.enqueue(zip.file(`${folderOf[reg.category]}/${reg.name}`, toCsv(reg.rows, reg.columns)));
              }
              return;
            }

            if (queue.length) {
              const batch = queue.splice(0, CONCURRENCY);
              const loaded = await Promise.all(batch.map((f) => loadEntry(f, showPersonal).then((buf) => ({ f, buf }))));
              for (const { f, buf } of loaded) {
                if (!buf) {
                  skipped.push(`${f.path}\t${f.doc ? 'สร้างเอกสาร PDF ไม่สำเร็จ' : 'โหลดไฟล์จากที่เก็บไม่สำเร็จ'}`);
                } else if (zip.count >= MAX_FILES || zip.bytes + buf.length > MAX_BYTES) {
                  skipped.push(`${f.path}\tเกินขนาดสูงสุดต่อครั้ง — แบ่งช่วงวันที่ให้สั้นลง`);
                } else {
                  controller.enqueue(zip.file(f.path, buf));
                }
              }
              return;
            }

            if (skipped.length) {
              controller.enqueue(zip.file('00-ไฟล์ที่ไม่ได้รวม.txt', `\uFEFF${skipped.join('\r\n')}\r\n`));
            }
            controller.enqueue(zip.finish());
            controller.close();
          } catch (err) {
            console.error('[api/accounting/archive stream]', err);
            controller.error(err);
          }
        },
      },
      { highWaterMark: 1 }
    );

    const label = range.mode === 'month' ? range.month : `${range.from}_${range.to}`;
    const filename = `เอกสารบัญชี-${label}.zip`;
    return new Response(stream, {
      headers: {
        'content-type': 'application/zip',
        'content-disposition': `attachment; filename="accounting-${label}.zip"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        'cache-control': 'no-store',
      },
    });
  } catch (err) {
    return routeError('[api/accounting/archive GET]', err);
  }
}

/** ไบต์ของรายการหนึ่งใน ZIP — ตัวเอกสารสร้าง PDF ตอนนี้ ไฟล์แนบโหลดจากที่เก็บ */
async function loadEntry(entry, showPersonal) {
  if (!entry.doc) return fetchFile(entry.key);
  try {
    const bytes = await renderAccountingDocument(entry.doc, { fetchFile, showPersonal });
    return bytes ? Buffer.from(bytes) : null;
  } catch (err) {
    console.error('[api/accounting/archive render]', entry.path, err);
    return null;
  }
}

/** ไบต์ของไฟล์จากที่เก็บ — ไม่เจอหรือโหลดไม่ได้คืน null (บันทึกไว้ในรายการที่ไม่ได้รวม) */
async function fetchFile(key) {
  try {
    if (storageMode() === 'local') return await readLocal(key);
    const res = await fetch(resolveDownloadUrl(key));
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
}

const n2 = (v) => Number(v ?? 0).toFixed(2);

function summaryCsv(range, s) {
  const rows = [['หัวข้อ', 'รายการ', 'จำนวน', 'ยอดเงิน']];
  rows.push(['ช่วงเวลา', `${range.from} ถึง ${range.to}`, '', '']);
  if (s.sales) {
    for (const t of s.sales.byType) rows.push(['เอกสารขาย', t.label, t.count, n2(t.grandTotal)]);
    rows.push(['เอกสารขาย', 'มูลค่าขายสุทธิ (ก่อน VAT, หักใบลดหนี้)', '', n2(s.sales.netSales)]);
    rows.push(['เอกสารขาย', 'ภาษีขายสุทธิ', '', n2(s.sales.outputVat)]);
    rows.push(['เอกสารขาย', 'ลูกค้าหัก ณ ที่จ่าย', '', n2(s.sales.withholding)]);
    rows.push(['เอกสารขาย', 'รับชำระแล้ว', '', n2(s.sales.collected)]);
    rows.push(['เอกสารขาย', 'ค้างรับ', '', n2(s.sales.outstanding)]);
    rows.push(['เอกสารขาย', 'ยกเลิก', s.sales.cancelled.count, n2(s.sales.cancelled.total)]);
  }
  if (s.expenses) {
    for (const c of s.expenses.byCategory) rows.push(['เบิกจ่าย', c.label, c.count, n2(c.amount)]);
    rows.push(['เบิกจ่าย', 'รวม (ไม่รวมใบชดเชยเงินทดรอง)', s.expenses.count, n2(s.expenses.amount)]);
    rows.push(['เบิกจ่าย', 'หัก ณ ที่จ่าย', '', n2(s.expenses.wht)]);
    rows.push(['เบิกจ่าย', 'ใบชดเชยส่วนเกินเงินทดรอง', s.expenses.reimbursement.count, n2(s.expenses.reimbursement.amount)]);
  }
  if (s.advances) {
    rows.push(['เงินทดรอง', 'โอนออก', s.advances.count, n2(s.advances.paid)]);
    rows.push(['เงินทดรอง', 'ใช้จริง', '', n2(s.advances.spent)]);
    rows.push(['เงินทดรอง', 'หัก ณ ที่จ่าย', '', n2(s.advances.wht)]);
    rows.push(['เงินทดรอง', 'ยังไม่เคลียร์', s.advances.openCount, n2(s.advances.openAmount)]);
  }
  if (s.purchase) {
    rows.push(['ใบขอซื้อ', 'สั่งซื้อ/โอนเงินแล้ว (ค่าใช้จ่าย)', s.purchase.count, n2(s.purchase.total)]);
    rows.push(['ใบขอซื้อ', 'VAT ของใบที่จ่ายแล้ว', '', n2(s.purchase.vat)]);
    rows.push(['ใบขอซื้อ', 'อนุมัติแล้ว รอสั่งซื้อ (ยังไม่จ่าย)', s.purchase.waiting.count, n2(s.purchase.waiting.total)]);
  }
  if (s.payroll) {
    rows.push(['เงินเดือน', 'เงินได้รวม', s.payroll.periods.length, n2(s.payroll.gross)]);
    rows.push(['เงินเดือน', 'ประกันสังคมลูกจ้าง', '', n2(s.payroll.sso)]);
    rows.push(['เงินเดือน', 'ประกันสังคมนายจ้าง (สมทบเท่ากัน)', '', n2(s.payroll.sso)]);
    rows.push(['เงินเดือน', 'ภาษีหัก ณ ที่จ่าย (ภ.ง.ด.1)', '', n2(s.payroll.tax)]);
    rows.push(['เงินเดือน', 'จ่ายสุทธิ', '', n2(s.payroll.net)]);
  }
  if (s.wht) {
    rows.push(['50 ทวิ', 'ภ.ง.ด.3 (บุคคลธรรมดา) — ภาษีที่หัก', s.wht.pnd3.count, n2(s.wht.pnd3.tax)]);
    rows.push(['50 ทวิ', 'ภ.ง.ด.3 — เงินได้ที่จ่าย', '', n2(s.wht.pnd3.amount)]);
    rows.push(['50 ทวิ', 'ภ.ง.ด.53 (นิติบุคคล) — ภาษีที่หัก', s.wht.pnd53.count, n2(s.wht.pnd53.tax)]);
    rows.push(['50 ทวิ', 'ภ.ง.ด.53 — เงินได้ที่จ่าย', '', n2(s.wht.pnd53.amount)]);
    rows.push(['50 ทวิ', 'ยกเลิก', s.wht.voided, '']);
    rows.push(['50 ทวิ', 'ร่างให้ลูกค้า (ลูกค้าเป็นผู้หัก)', s.wht.drafts, '']);
  }
  return toCsv(rows.slice(1), rows[0].map((label, i) => ({ label, map: (r) => r[i] })));
}

function issuesCsv(issues) {
  const rows = issues.flatMap((i) => i.items.map((it) => ({ title: i.title, label: it.label })));
  return toCsv(rows, [
    { label: 'ประเด็น', map: (r) => r.title },
    { label: 'รายการ', map: (r) => r.label },
  ]);
}
