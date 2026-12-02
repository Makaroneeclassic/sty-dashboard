/**
 * กระทบยอดข้อมูลในระบบกับไฟล์ ProMaxx ต้นทาง
 *
 *   npm run check:promaxx -- <ไฟล์.bak> [--company STY]
 *
 * เทียบจำนวนแถวและยอดรวมของข้อมูลหลักที่ import:promaxx นำเข้า — ถ้าตรงทุกบรรทัด
 * แปลว่านำเข้าครบและไม่มีแถวซ้ำ ออกด้วยรหัส 1 ถ้ามีบรรทัดไม่ตรง (ใช้ใน cron ได้)
 *
 * เฟส 3 จะเพิ่มการเทียบเอกสาร (จำนวนใบ/ยอดเงินต่อชนิดต่อวัน) และภาษีขาย/ซื้อรายเดือน
 */

process.env.TZ = 'Asia/Bangkok';

import 'dotenv/config';
import pg from 'pg';
import { sslOptions, pgConnectionString } from '../lib/db.js';
import { openProMaxx } from './lib/promaxx-source.mjs';

const argv = process.argv.slice(2);
const companyCode = argv.includes('--company') ? argv[argv.indexOf('--company') + 1] : 'STY';
const bakPath = argv.find((a, i) => !a.startsWith('--') && argv[i - 1] !== '--company');
if (!bakPath) {
  console.error('วิธีใช้: npm run check:promaxx -- <ไฟล์.bak> [--company STY]');
  process.exit(1);
}

const round2 = (n) => Math.round(Number(n ?? 0) * 100) / 100;
const HISTORY_PREFIXES = ['ORNM', 'ORVM', 'ORNC', 'ORVC', 'XXOS', 'OOQ', 'IRVC', 'IRNC', 'IRVM', 'IRNM', 'IVVS'];
let history = {};

async function main() {
  console.log(`→ กระทบยอด ProMaxx กับบริษัท ${companyCode}`);
  const source = await openProMaxx(bakPath);
  let s;
  try {
    const q = source.query;
    // นับในโค้ด ไม่ใช้ WHERE กับคอลัมน์ข้อความ (index ข้อความในสำเนาเชื่อไม่ได้ — ดู promaxx-source.mjs)
    const [items, persons, addresses, barcodes, prices, lastPrices, groupsL1, groupsL2, vouchers, trans] = await Promise.all([
      q('SELECT SYSITEMID, FUSED FROM ITEMS'),
      q('SELECT SYSPERSONID, PERSONTYPE FROM PERSON'),
      q('SELECT SYSPERSONID FROM PERSONADDRESS'),
      q('SELECT BARCODE FROM ITEMBARCODE'),
      q('SELECT SYSITEMID, LEVELNO, PRICE FROM ITEMPRICELEVEL'),
      q('SELECT SYSPERSONID, SYSITEMID FROM PERSONMEMLASTPRICE'),
      q('SELECT SYSITEMGROUPL1ID FROM ITEMGROUPL1'),
      q('SELECT SYSITEMGROUPL2ID FROM ITEMGROUPL2'),
      q('SELECT SYSVOUCHERID, VOUCHERPREFIX FROM VOUCHER'),
      q('SELECT SYSVOUCHERID, GRANDTOTAL FROM TRANS'),
    ]);
    // ประวัติเอกสาร: จำนวนใบและยอดรวมต่อชนิด (เฉพาะชนิดที่ import:promaxx-history ย้าย)
    const vp = new Map(vouchers.map((v) => [v.sysvoucherid, String(v.voucherprefix).trim()]));
    history = {};
    for (const t of trans) {
      const p = vp.get(t.sysvoucherid);
      if (!HISTORY_PREFIXES.includes(p)) continue;
      history[p] = history[p] ?? { n: 0, sum: 0 };
      history[p].n += 1;
      history[p].sum = round2(history[p].sum + round2(t.grandtotal));
    }
    const personIds = new Set(persons.map((p) => p.syspersonid));
    s = {
      items: items.length,
      itemsActive: items.filter((i) => i.fused === 1).length,
      customers: persons.filter((p) => p.persontype !== 'S').length,
      suppliers: persons.filter((p) => p.persontype === 'S').length,
      addresses: addresses.filter((a) => personIds.has(a.syspersonid)).length,
      barcodes: new Set(barcodes.map((b) => String(b.barcode ?? '').trim()).filter(Boolean)).size,
      groups: groupsL1.length + groupsL2.length,
      salePriceSum: round2(prices.filter((p) => p.levelno === 0).reduce((t, p) => t + round2(p.price), 0)),
      lastPrices: new Set(lastPrices.map((l) => `${l.syspersonid}:${l.sysitemid}`)).size,
    };
  } finally {
    await source.close();
  }

  const client = new pg.Client({ connectionString: pgConnectionString(), ssl: sslOptions() });
  await client.connect();
  let t;
  try {
    const c = await client.query('SELECT id FROM companies WHERE code = $1', [companyCode]);
    if (!c.rows.length) throw new Error(`ไม่พบบริษัทรหัส ${companyCode}`);
    const id = c.rows[0].id;
    const one = async (sql) => Number((await client.query(sql, [id, 'promaxx'])).rows[0].n);
    const hist = await client.query(
      // ชนิดเอกสารเดิมอยู่ในหมายเหตุ "ประวัติจาก ProMaxx (IRNC)" — เลขเอกสารซื้อบางใบเป็นเลขบิลผู้จำหน่าย ใช้แยกชนิดไม่ได้
      `SELECT substring(n from 'ProMaxx \\(([A-Z]+)\\)') p, count(*)::int n, coalesce(sum("grandTotal"), 0)::float s FROM (
         SELECT "internalNotes" n, "grandTotal" FROM sales_documents WHERE "companyId" = $1 AND "sourceSystem" = $2
         UNION ALL SELECT note n, "grandTotal" FROM purchase_documents WHERE "companyId" = $1 AND "sourceSystem" = $2) x GROUP BY 1`,
      [id, 'promaxx']
    );
    var targetHistory = Object.fromEntries(hist.rows.map((r) => [r.p, { n: r.n, sum: round2(r.s) }]));
    t = {
      items: await one(`SELECT count(*) n FROM inventory_items WHERE "companyId" = $1 AND "sourceSystem" = $2`),
      itemsActive: await one(`SELECT count(*) n FROM inventory_items WHERE "companyId" = $1 AND "sourceSystem" = $2 AND "isActive" AND "deletedAt" IS NULL`),
      customers: await one(`SELECT count(*) n FROM partners WHERE "companyId" = $1 AND "sourceSystem" = $2 AND type = 'customer'`),
      suppliers: await one(`SELECT count(*) n FROM partners WHERE "companyId" = $1 AND "sourceSystem" = $2 AND type = 'supplier'`),
      addresses: await one(`SELECT count(*) n FROM partner_addresses a JOIN partners p ON p.id = a."partnerId" WHERE p."companyId" = $1 AND p."sourceSystem" = $2`),
      barcodes: await one(`SELECT count(*) n FROM item_barcodes WHERE "companyId" = $1 AND "sourceSystem" = $2`),
      groups: await one(`SELECT count(*) n FROM item_groups WHERE "companyId" = $1 AND "sourceSystem" = $2`),
      salePriceSum: round2(await one(`SELECT coalesce(sum("salePrice"), 0) n FROM inventory_items WHERE "companyId" = $1 AND "sourceSystem" = $2`)),
      lastPrices: await one(`SELECT count(*) n FROM partner_last_prices l JOIN partners p ON p.id = l."partnerId" WHERE p."companyId" = $1 AND p."sourceSystem" = $2`),
    };
  } finally {
    await client.end();
  }

  const labels = {
    items: 'สินค้าทั้งหมด',
    itemsActive: 'สินค้าที่ใช้งาน',
    customers: 'ลูกค้า',
    suppliers: 'ผู้จำหน่าย',
    addresses: 'ที่อยู่คู่ค้า',
    barcodes: 'บาร์โค้ด',
    groups: 'กลุ่มสินค้า',
    salePriceSum: 'ผลรวมราคาขาย',
    lastPrices: 'ราคาล่าสุดต่อลูกค้า',
  };
  let bad = 0;
  console.log(`\n  ${'รายการ'.padEnd(20)} ${'ProMaxx'.padStart(14)} ${'ระบบนี้'.padStart(14)}`);
  for (const key of Object.keys(labels)) {
    const same = s[key] === t[key];
    if (!same) bad += 1;
    console.log(`  ${same ? '✓' : '✗'} ${labels[key].padEnd(18)} ${String(s[key]).padStart(14)} ${String(t[key]).padStart(14)}`);
  }
  if (Object.keys(targetHistory).length) {
    console.log(`\n  ประวัติเอกสาร (จำนวนใบ / ยอดรวม)`);
    for (const p of HISTORY_PREFIXES) {
      const a = history[p] ?? { n: 0, sum: 0 };
      const b = targetHistory[p] ?? { n: 0, sum: 0 };
      const same = a.n === b.n && Math.abs(a.sum - b.sum) < 0.01;
      if (!same) bad += 1;
      console.log(`  ${same ? '✓' : '✗'} ${p.padEnd(6)} ${`${a.n} / ${a.sum.toLocaleString('th-TH')}`.padStart(26)} ${`${b.n} / ${b.sum.toLocaleString('th-TH')}`.padStart(26)}`);
    }
  } else {
    console.log('\n  (ยังไม่ได้ย้ายประวัติเอกสาร — npm run import:promaxx-history)');
  }
  console.log(bad ? `\n✗ ไม่ตรง ${bad} รายการ` : '\n✓ ตรงทุกรายการ');
  process.exitCode = bad ? 1 : 0;
}

main().catch((err) => {
  console.error(`✗ ${err.message}`);
  process.exitCode = 1;
});
