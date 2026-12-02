/**
 * ย้ายประวัติเอกสารขายและซื้อจาก ProMaxx เข้าระบบ — ทำครั้งเดียว หลัง import:promaxx (ข้อมูลหลัก)
 *
 *   npm run import:promaxx-history -- <ไฟล์.bak> [--company STY] [--open-since 2026-11-01] [--dry-run] [--force]
 *
 * ย้ายเป็น "ประวัติ" เท่านั้น: ไม่สร้างการเคลื่อนไหวสต็อก (ยอดคงเหลือมาจากการนับยอดยกมา
 * ที่หน้า /stock-count) เลขเอกสารใช้เลขเดิมของ ProMaxx จึงไม่ชนกับเลขใหม่ของระบบ (RE-/TIV-/GR-)
 *
 * ชนิดเอกสารที่ย้าย:
 *   ขาย  ORNM → receipt · ORVM → receipt_tax_invoice · ORNC → invoice · ORVC → tax_invoice
 *        XXOS (ใบแจ้งหนี้) → invoice · OOQ (ใบเสนอราคา) → quotation
 *   ซื้อ  IRVC IRNC (เงินเชื่อ) · IRVM IRNM (เงินสด) · IVVS (ใบกำกับภาษีซื้อแยก ไม่รับของ)
 * ที่ไม่ย้าย: เอกสารสต็อกล้วน (เบิกประกอบ ตัดชำรุด ชุดสินค้า ใบนับ ปรับปรุง) ใบมัดจำ ใบจอง
 *   ใบส่งของที่ไม่มีราคา และใบรับชำระ (ใช้คิดสถานะการชำระแทน)
 *
 * สถานะการชำระ:
 * - บิลเงินสด = จ่ายแล้ว (วิธีชำระตามที่บันทึกใน ProMaxx)
 * - ใบแจ้งหนี้ (XXOS) ที่ออกใบกำกับภาษีต่อแล้ว = แปลงแล้ว (converted) — ไม่นับยอดขายซ้ำ
 * - บิลเงินเชื่อ ProMaxx ไม่มีข้อมูลการรับ/จ่ายเงินที่เชื่อถือได้ (ไม่เคยใช้ใบจ่ายชำระเจ้าหนี้)
 *   จึงถือว่าจ่ายแล้วทั้งหมด ยกเว้นบิลตั้งแต่วันที่ --open-since ที่ให้ค้างไว้ตามจริง
 *   รายการ "จ่ายแล้ว" ที่ถือเอาเองถูกบันทึกเป็นการชำระวิธี 'history' ให้เห็นว่าไม่ใช่เงินจริง
 *
 * รันซ้ำ: ไม่ยอมถ้าเคยย้ายแล้ว (จะทับการแก้ไขในระบบนี้) ต้องใส่ --force
 */

process.env.TZ = 'Asia/Bangkok';

import 'dotenv/config';
import { randomUUID } from 'crypto';
import { openProMaxx } from './lib/promaxx-source.mjs';
import { connect, bulkUpsert, bulkInsert } from './lib/pg-bulk.mjs';

const SOURCE = 'promaxx';
const SALES_TYPES = { ORNM: 'receipt', ORVM: 'receipt_tax_invoice', ORNC: 'invoice', ORVC: 'tax_invoice', XXOS: 'invoice', OOQ: 'quotation' };
const SALES_CREDIT = new Set(['ORNC', 'ORVC', 'XXOS']);
// IVVS = ใบกำกับภาษีซื้อที่มาทีหลังของของที่รับไปแล้วในใบอื่น → tax_only ไม่นับเป็นยอดซื้อ (นับแค่ภาษีซื้อ)
const PURCHASE_TYPES = { IRVC: 'credit', IRNC: 'credit', IRVM: 'cash', IRNM: 'cash', IVVS: 'tax_only' };
/** ยอดต่อใบที่เกินนี้ถูกติดหมายเหตุให้ตรวจ — ข้อมูลเดิมมีใบที่พิมพ์จำนวนผิด (เช่น ใบเสนอราคา 253 ล้าน) */
const SUSPICIOUS_TOTAL = 1_000_000;
const SUSPICIOUS_NOTE = '⚠ ยอดสูงผิดปกติ — ตรวจสอบกับเอกสารจริง (อาจพิมพ์จำนวนผิดใน ProMaxx)';

const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const flag = (n) => argv.includes(n);
const bakPath = argv.find((a, i) => !a.startsWith('--') && !['--company', '--open-since'].includes(argv[i - 1]));
const companyCode = opt('--company', 'STY');
const openSince = opt('--open-since', null);
const dryRun = flag('--dry-run');
const force = flag('--force');
if (!bakPath || (openSince && !/^\d{4}-\d{2}-\d{2}$/.test(openSince))) {
  console.error('วิธีใช้: npm run import:promaxx-history -- <ไฟล์.bak> [--company STY] [--open-since YYYY-MM-DD] [--dry-run] [--force]');
  process.exit(1);
}

const str = (v) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return s === '' ? null : s;
};
const money = (v) => Math.round((Number(v) || 0) * 100) / 100;
const cut = (v, n) => (v == null ? null : String(v).slice(0, n));
/** วันที่ตามเวลาไทย (YYYY-MM-DD) จาก Date ที่ node-firebird คืนมา (ตีความเป็นเวลาไทยแล้ว) */
const thDate = (d) => (d ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(d) : null);

async function main() {
  const started = Date.now();
  console.log(`→ ย้ายประวัติเอกสารจาก ProMaxx เข้าบริษัท ${companyCode}${dryRun ? ' (ทดลอง)' : ''}`);

  const client = await connect();
  try {
    const co = await client.query('SELECT * FROM companies WHERE code = $1', [companyCode]);
    if (!co.rows.length) throw new Error(`ไม่พบบริษัท ${companyCode} — รัน db:seed:sty และ import:promaxx ก่อน`);
    const company = co.rows[0];
    const companyId = company.id;
    const items = await client.query(`SELECT id, "sourceRef" FROM inventory_items WHERE "companyId" = $1 AND "sourceSystem" = $2`, [companyId, SOURCE]);
    if (!items.rows.length) throw new Error('ยังไม่ได้ย้ายข้อมูลหลัก — รัน npm run import:promaxx ก่อน');
    const itemIds = new Map(items.rows.map((r) => [r.sourceRef, r.id]));
    const partners = await client.query(`SELECT id, "sourceRef", name, "taxId", "taxBranch" FROM partners WHERE "companyId" = $1 AND "sourceSystem" = $2`, [companyId, SOURCE]);
    const partnerBySrc = new Map(partners.rows.map((r) => [r.sourceRef, r]));
    const owner = await client.query(`SELECT id FROM users WHERE "companyId" = $1 ORDER BY (role = 'owner') DESC, "createdAt" ASC LIMIT 1`, [companyId]);
    if (!owner.rows.length) throw new Error('ไม่พบผู้ใช้ของบริษัท (ใช้เป็นผู้สร้างเอกสารประวัติ)');
    const ownerId = owner.rows[0].id;

    if (!dryRun && !force) {
      const done = await client.query(`SELECT count(*)::int n FROM sales_documents WHERE "companyId" = $1 AND "sourceSystem" = $2`, [companyId, SOURCE]);
      if (done.rows[0].n > 0) throw new Error(`ย้ายประวัติไปแล้ว (${done.rows[0].n} ใบ) — รันซ้ำจะทับสิ่งที่แก้ในระบบนี้ ถ้าตั้งใจให้ใส่ --force`);
    }

    // ---- อ่านจาก ProMaxx (ทั้งตาราง แล้วกรองในโค้ด — ดู promaxx-source.mjs) ----
    const source = await openProMaxx(bakPath);
    let src;
    try {
      const q = source.query;
      const [vouchers, trans, extra, details, units, prenames, provinces, links] = await Promise.all([
        q('SELECT SYSVOUCHERID, VOUCHERPREFIX FROM VOUCHER'),
        q(`SELECT SYSTRANNO, TRANNO, SYSVOUCHERID, SYSPERSONID, TRANDATE, FCANCEL, TRANTAXTYPE, TAXRATE,
                  SUBTOTALNONEVAT, SUBTOTALHAVEVAT, TOTALNONEVAT, TOTALHAVEVAT, TOTAL, TOTALVAT, GRANDTOTAL,
                  TOTALCASHDISCOUNT, REFERENCENO1, COMMENTS, TOTALPAYBYCASH, TOTALPAYBYCHEQUE, TOTALPAYBYCREDITCARD,
                  TOTALPAYBYTRANFER, DATECREATED FROM TRANS`),
        q(`SELECT SYSTRANNO, SYSPRENAME, FNAME, MNAME, LNAME, ADDRESS1, ADDRESS2, SYSPROVINCEID, ZIPCODE, TEL, MOBILE,
                  TAXID, TAXBRANCHID, DUEDATE, REFERENCEDATE1 FROM TRANEXTRAINFO`),
        q(`SELECT SYSTRANNO, DETAILNO, PARENTDETAILNO, SYSITEMID, ITEMNAME, SYSUNITID, QUANTITY, PRICE, DISCOUNT, AMOUNT,
                  UNITCOST, TAXTYPE FROM TRANDETAILITEM`),
        q('SELECT SYSUNITID, UNITNAME FROM UNITNAME'),
        q('SELECT SYSPRENAME, PRENAME FROM PRENAME'),
        q('SELECT SYSPROVINCEID, PROVINCENAME FROM PROVINCE'),
        q('SELECT SYSTRANNO, LINKSYSTRANNO, AMOUNT FROM TRANLINKTRANNO'),
      ]);
      src = { vouchers, trans, extra, details, units, prenames, provinces, links };
    } finally {
      await source.close();
    }

    const voucher = new Map(src.vouchers.map((v) => [v.sysvoucherid, str(v.voucherprefix)]));
    const extraBy = new Map(src.extra.map((e) => [e.systranno, e]));
    const unitName = new Map(src.units.map((u) => [u.sysunitid, str(u.unitname)]));
    const prename = new Map(src.prenames.filter((p) => p.sysprename > 0 && !/^[-\s]*$/.test(p.prename ?? '')).map((p) => [p.sysprename, str(p.prename)]));
    const province = new Map(src.provinces.filter((p) => p.sysprovinceid > 0).map((p) => [p.sysprovinceid, str(p.provincename)?.replace(/^จ\.\s*/, '')]));
    const detailsBy = new Map();
    for (const d of src.details) {
      if (d.parentdetailno) continue; // ชิ้นส่วนย่อยของชุดสินค้า — ราคาอยู่ที่บรรทัดแม่
      if (!detailsBy.has(d.systranno)) detailsBy.set(d.systranno, []);
      detailsBy.get(d.systranno).push(d);
    }
    for (const list of detailsBy.values()) list.sort((a, b) => a.detailno - b.detailno);

    // ใบแจ้งหนี้ที่ถูกอ้างถึงจากใบกำกับภาษี/ใบเสร็จ = แปลงแล้ว
    const trannoBySys = new Map(src.trans.map((t) => [t.systranno, str(t.tranno)]));
    const converted = new Set();
    for (const t of src.trans) if (str(t.referenceno1)) converted.add(str(t.referenceno1));
    for (const l of src.links) if (trannoBySys.has(l.linksystranno)) converted.add(trannoBySys.get(l.linksystranno));

    const counterparty = (t) => {
      const e = extraBy.get(t.systranno);
      const p = partnerBySrc.get(String(t.syspersonid));
      const name = e ? [prename.get(e.sysprename), str(e.fname), str(e.mname), str(e.lname)].filter(Boolean).join(' ') : null;
      const address = e ? [str(e.address1), str(e.address2), province.get(e.sysprovinceid), str(e.zipcode)].filter(Boolean).join(' ') : null;
      return {
        partner: p ?? null,
        name: cut(name || p?.name || 'เงินสด', 255),
        taxId: cut(str(e?.taxid)?.replace(/\D/g, '') || p?.taxId || null, 20),
        branch: cut(str(e?.taxbranchid) || p?.taxBranch || null, 20),
        address: address || null,
        phone: cut([str(e?.tel), str(e?.mobile)].filter(Boolean).join(', ') || null, 50),
        dueDate: thDate(e?.duedate),
        refDate: thDate(e?.referencedate1),
      };
    };
    const vatOf = (t) => {
      const vat = money(t.totalvat);
      const rate = Number(t.taxrate) || 0;
      if (vat <= 0 || rate <= 0) return { vatMode: 'none', vatRate: 0, vatBase: 0, vatAmount: 0 };
      return { vatMode: t.trantaxtype === 'E' ? 'exclusive' : 'inclusive', vatRate: rate, vatBase: money(t.total), vatAmount: vat };
    };
    const totals = (t) => {
      const subtotal = money(Number(t.subtotalnonevat) + Number(t.subtotalhavevat));
      const afterTrade = money(Number(t.totalnonevat) + Number(t.totalhavevat));
      return { subtotal, discountAmount: money(Math.max(0, subtotal - afterTrade) + Number(t.totalcashdiscount || 0)), grandTotal: money(t.grandtotal) };
    };
    const methodOf = (t) =>
      Number(t.totalpaybytranfer) > 0 ? 'transfer' : Number(t.totalpaybycheque) > 0 ? 'cheque' : Number(t.totalpaybycreditcard) > 0 ? 'card' : 'cash';
    const isOpen = (date) => Boolean(openSince && date && date >= openSince);
    const now = new Date();
    const issuer = {
      name: company.legalName || company.name,
      taxId: company.taxId,
      branchName: company.branchName,
      branchCode: company.branchCode,
      address: [company.addressLine, company.subDistrict, company.district, company.province, company.postalCode].filter(Boolean).join(' '),
      phone: company.phone,
      vatRegistered: company.vatRegistered,
    };

    // ---- เอกสารขาย ---------------------------------------------------------
    const sales = [];
    const salesItems = [];
    const salesPays = [];
    const skipped = {};
    const purchases = [];
    const purchaseItems = [];
    const purchasePays = [];
    for (const t of src.trans) {
      const prefix = voucher.get(t.sysvoucherid);
      const docNumber = cut(str(t.tranno), 40);
      if (!docNumber) continue;
      const date = thDate(t.trandate);
      const cp = counterparty(t);
      const v = vatOf(t);
      const tot = totals(t);
      const lines = detailsBy.get(t.systranno) ?? [];

      if (SALES_TYPES[prefix]) {
        const id = randomUUID();
        const credit = SALES_CREDIT.has(prefix);
        let status;
        let paid = 0;
        if (t.fcancel) status = 'cancelled';
        else if (prefix === 'OOQ') status = 'sent';
        else if (prefix === 'XXOS' && converted.has(docNumber)) status = 'converted';
        else if (credit && isOpen(date)) status = 'sent';
        else {
          status = 'paid';
          paid = tot.grandTotal;
        }
        sales.push({
          id, companyId, docType: SALES_TYPES[prefix], docNumber, status, issueDate: date,
          dueDate: credit ? cp.dueDate : null, issuerSnapshot: JSON.stringify(issuer),
          customerName: cp.name, customerTaxId: cp.taxId, customerBranch: cp.branch, customerAddress: cp.address, customerPhone: cp.phone,
          partnerId: cp.partner?.id ?? null,
          subtotal: tot.subtotal, discountAmount: tot.discountAmount, ...v, grandTotal: tot.grandTotal, netPayable: tot.grandTotal,
          paidAmount: paid, paymentMethod: paid ? (credit ? 'history' : methodOf(t)) : credit ? 'credit' : null, paidAt: paid ? t.trandate : null,
          internalNotes: [tot.grandTotal > SUSPICIOUS_TOTAL ? SUSPICIOUS_NOTE : null, str(t.comments), `ประวัติจาก ProMaxx (${prefix})`].filter(Boolean).join('\n'),
          businessLine: 'shop', stockPosted: false, sourceSystem: SOURCE, sourceRef: String(t.systranno),
          createdById: ownerId, createdAt: t.datecreated ?? t.trandate, updatedAt: now,
        });
        lines.forEach((d, i) =>
          salesItems.push({
            id: randomUUID(), documentId: id, sortOrder: i, itemId: itemIds.get(String(d.sysitemid)) ?? null,
            name: cut(str(d.itemname) ?? '-', 255), quantity: money(d.quantity), unitLabel: cut(unitName.get(d.sysunitid) ?? 'ชิ้น', 32),
            unitPrice: money(d.price), discountAmount: money(d.discount), lineTotal: money(d.amount),
            isVatExempt: d.taxtype === 'N', unitCostAtSale: Number(d.unitcost) > 0 ? money(d.unitcost) : null,
          })
        );
        if (paid > 0) {
          salesPays.push({
            id: randomUUID(), companyId, documentId: id, kind: 'full', amount: paid, method: credit ? 'history' : methodOf(t),
            paidAt: t.trandate, note: credit ? 'ประวัติจาก ProMaxx — ไม่มีข้อมูลการรับเงินจริง ถือว่ารับแล้ว' : 'ประวัติจาก ProMaxx',
          });
        }
      } else if (PURCHASE_TYPES[prefix]) {
        const id = randomUUID();
        const term = PURCHASE_TYPES[prefix];
        let status;
        let paid = 0;
        if (t.fcancel) status = 'cancelled';
        else if (term === 'credit' && isOpen(date)) status = 'received';
        else {
          status = 'paid';
          paid = tot.grandTotal;
        }
        purchases.push({
          id, companyId, supplierId: cp.partner?.id ?? null, docNumber, status, paymentTerm: term, issueDate: date,
          dueDate: term === 'credit' ? cp.dueDate : null, supplierName: cp.name, supplierTaxId: cp.taxId, supplierBranch: cp.branch,
          supplierInvoiceNo: cut(str(t.referenceno1), 60), supplierInvoiceDate: cp.refDate,
          subtotal: tot.subtotal, discountAmount: tot.discountAmount, ...v, grandTotal: tot.grandTotal, paidAmount: paid,
          stockPosted: false,
          note: [tot.grandTotal > SUSPICIOUS_TOTAL ? SUSPICIOUS_NOTE : null, str(t.comments), prefix === 'IVVS' ? 'ใบกำกับภาษีซื้อแยก (ไม่ได้รับของในใบนี้)' : null, `ประวัติจาก ProMaxx (${prefix})`].filter(Boolean).join('\n'),
          sourceSystem: SOURCE, sourceRef: String(t.systranno), createdById: ownerId, cancelledAt: t.fcancel ? t.trandate : null,
          createdAt: t.datecreated ?? t.trandate, updatedAt: now,
        });
        lines.forEach((d, i) =>
          purchaseItems.push({
            id: randomUUID(), documentId: id, sortOrder: i, itemId: itemIds.get(String(d.sysitemid)) ?? null,
            name: cut(str(d.itemname) ?? '-', 255), quantity: money(d.quantity), unitLabel: cut(unitName.get(d.sysunitid) ?? 'ชิ้น', 32),
            unitPrice: money(d.price), discountAmount: money(d.discount), lineTotal: money(d.amount),
            unitCost: Number(d.unitcost) > 0 ? Number(d.unitcost) : null,
          })
        );
        if (paid > 0 && term !== 'tax_only') {
          purchasePays.push({
            id: randomUUID(), companyId, documentId: id, amount: paid, method: term === 'cash' ? (methodOf(t) === 'card' ? 'transfer' : methodOf(t)) : 'history',
            paidAt: t.trandate, note: term === 'cash' ? 'ประวัติจาก ProMaxx' : 'ประวัติจาก ProMaxx — ไม่มีข้อมูลการจ่ายจริง ถือว่าจ่ายแล้ว',
          });
        }
      } else {
        skipped[prefix ?? '?'] = (skipped[prefix ?? '?'] ?? 0) + 1;
      }
    }

    const sumBy = (rows) => rows.reduce((n, r) => n + r.grandTotal, 0);
    console.log(`  ขาย ${sales.length} ใบ (${salesItems.length} รายการ, รวม ${money(sumBy(sales)).toLocaleString('th-TH')} บาท)`);
    console.log(`  ซื้อ ${purchases.length} ใบ (${purchaseItems.length} รายการ, รวม ${money(sumBy(purchases)).toLocaleString('th-TH')} บาท)`);
    console.log(`  ค้างตามจริง (ตั้งแต่ ${openSince ?? '-'}): ขาย ${sales.filter((s) => s.status === 'sent' && s.docType !== 'quotation').length} · ซื้อ ${purchases.filter((p) => p.status === 'received').length}`);
    const odd = [...sales, ...purchases].filter((r) => r.grandTotal > SUSPICIOUS_TOTAL);
    if (odd.length) console.log(`  ⚠ ยอดสูงผิดปกติ (> ${SUSPICIOUS_TOTAL.toLocaleString('th-TH')}): ${odd.map((r) => `${r.docNumber} ${r.grandTotal.toLocaleString('th-TH')}`).join(' · ')}`);
    console.log(`  ไม่ย้าย: ${Object.entries(skipped).map(([k, n]) => `${k} ${n}`).join(' · ')}`);
    if (dryRun) return;

    await client.query('BEGIN');
    try {
      // ---- ขาย ----
      const salesCols = Object.keys(sales[0]);
      const savedSales = await bulkUpsert(client, 'sales_documents', salesCols, sales, {
        conflict: ['companyId', 'docNumber'],
        update: salesCols.filter((c) => !['id', 'companyId', 'docNumber', 'createdById', 'createdAt'].includes(c)),
        returning: ['id', 'docNumber'],
      });
      const realSalesId = new Map(savedSales.map((r) => [r.docNumber, r.id]));
      const salesIdMap = new Map(sales.map((s) => [s.id, realSalesId.get(s.docNumber)]));
      const salesDocIds = [...realSalesId.values()];
      await client.query('DELETE FROM sales_document_items WHERE "documentId" = ANY($1::uuid[])', [salesDocIds]);
      await client.query('DELETE FROM sales_payments WHERE "documentId" = ANY($1::uuid[])', [salesDocIds]);
      const si = salesItems.map((r) => ({ ...r, documentId: salesIdMap.get(r.documentId) }));
      if (si.length) await bulkInsert(client, 'sales_document_items', Object.keys(si[0]), si);
      const sp = salesPays.map((r) => ({ ...r, documentId: salesIdMap.get(r.documentId) }));
      if (sp.length) await bulkInsert(client, 'sales_payments', Object.keys(sp[0]), sp);

      // ---- ซื้อ ----
      const purCols = Object.keys(purchases[0]);
      const savedPur = await bulkUpsert(client, 'purchase_documents', purCols, purchases, {
        conflict: ['companyId', 'docNumber'],
        update: purCols.filter((c) => !['id', 'companyId', 'docNumber', 'createdById', 'createdAt'].includes(c)),
        returning: ['id', 'docNumber'],
      });
      const realPurId = new Map(savedPur.map((r) => [r.docNumber, r.id]));
      const purIdMap = new Map(purchases.map((p) => [p.id, realPurId.get(p.docNumber)]));
      const purDocIds = [...realPurId.values()];
      await client.query('DELETE FROM purchase_document_items WHERE "documentId" = ANY($1::uuid[])', [purDocIds]);
      await client.query('DELETE FROM purchase_payments WHERE "documentId" = ANY($1::uuid[])', [purDocIds]);
      const pi = purchaseItems.map((r) => ({ ...r, documentId: purIdMap.get(r.documentId) }));
      if (pi.length) await bulkInsert(client, 'purchase_document_items', Object.keys(pi[0]), pi);
      const pp = purchasePays.map((r) => ({ ...r, documentId: purIdMap.get(r.documentId) }));
      if (pp.length) await bulkInsert(client, 'purchase_payments', Object.keys(pp[0]), pp);

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    }
    console.log(`\n✓ เสร็จใน ${((Date.now() - started) / 1000).toFixed(1)} วินาที — ตรวจยอดด้วย npm run check:promaxx -- ${bakPath}`);
  } finally {
    await client.end();
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(`\n✗ ย้ายประวัติไม่สำเร็จ: ${err.message}`);
    process.exit(1);
  });
