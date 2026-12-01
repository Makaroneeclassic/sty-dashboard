/**
 * นำเข้าข้อมูลจาก ProMaxx (ไฟล์ .bak ที่สำรองทุกวัน) เข้าระบบร้าน STY
 *
 *   npm run import:promaxx -- <ไฟล์.bak> [--company STY] [--dry-run] [--keep-container]
 *
 * รอบนี้ (เฟส 1) นำเข้าข้อมูลหลัก เรียงตาม foreign key:
 *   กลุ่มสินค้า → คู่ค้า + ที่อยู่ → สินค้า → บาร์โค้ด → ราคาล่าสุดต่อลูกค้า
 * เอกสารซื้อขายและการเคลื่อนไหวสต็อกจะตามมาในเฟส 3
 *
 * รันซ้ำทุกวันได้: ทุกแถวมี (sourceSystem = 'promaxx', sourceRef = คีย์ใน ProMaxx)
 * เป็น unique จึงใช้ INSERT … ON CONFLICT DO UPDATE — แถวที่ ProMaxx แก้จะถูกอัปเดต
 * แถวใหม่ถูกเพิ่ม และไม่มีวันเกิดแถวซ้ำ สินค้าที่หายไปจาก ProMaxx ถูกปิด (isActive=false)
 * ไม่ใช่ลบ เพราะอาจมีเอกสารในระบบนี้ผูกอยู่
 *
 * ทางเดียว: อ่านจาก ProMaxx อย่างเดียว ไม่เคยเขียนกลับ ไฟล์ .bak ต้นฉบับไม่ถูกแตะ
 *
 * สิ่งที่ "ไม่" ทับตอนนำเข้าซ้ำ: ยอดคงเหลือ (quantity) และจุดสั่งซื้อ (reorderPoint)
 * ของสินค้า — สองค่านี้เป็นของระบบนี้ (ยอดคงเหลือคำนวณจากการเคลื่อนไหว)
 */

// เวลาใน Firebird เป็นเวลาท้องถิ่นไม่มีโซน — ตีความเป็นเวลาไทยเสมอ ไม่ว่าเซิร์ฟเวอร์ตั้งโซนอะไร
process.env.TZ = 'Asia/Bangkok';

import 'dotenv/config';
import { randomUUID } from 'crypto';
import pg from 'pg';
import { sslOptions, pgConnectionString } from '../lib/db.js';
import { openProMaxx } from './lib/promaxx-source.mjs';

const SOURCE = 'promaxx';
const CHUNK = 500;

// ---------------------------------------------------------------------------
// อาร์กิวเมนต์
// ---------------------------------------------------------------------------

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const option = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const bakPath = argv.find((a, i) => !a.startsWith('--') && !['--company'].includes(argv[i - 1]));
const companyCode = option('--company', 'STY');
const dryRun = flag('--dry-run');
const keepContainer = flag('--keep-container');

if (!bakPath) {
  console.error('วิธีใช้: npm run import:promaxx -- <ไฟล์.bak> [--company STY] [--dry-run] [--keep-container]');
  process.exit(1);
}

// ---------------------------------------------------------------------------
// ตัวช่วยแปลงค่า
// ---------------------------------------------------------------------------

const str = (v) => {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s === '' ? null : s;
};
const num = (v) => (v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));
const money = (v) => (num(v) === null ? null : Math.round(num(v) * 100) / 100);
const cut = (v, n) => (v === null ? null : v.slice(0, n));

/** "สยามเอส.เอ.เค , ศักดิ์อะไหล่ ( SAK )" → "SAK" */
function groupPrefix(name) {
  const m = String(name ?? '').match(/\(\s*([A-Za-z]{2,5})\s*\)\s*$/);
  return m ? m[1].toUpperCase() : null;
}

/** "จ.สุราษฎร์ธานี" → "สุราษฎร์ธานี" */
function provinceName(name) {
  const s = str(name);
  if (!s) return null;
  return s.replace(/^จ\.\s*/, '').replace(/^จังหวัด\s*/, '');
}

function personName(p, prenames) {
  const pre = prenames.get(p.sysprename);
  const parts = [pre, str(p.fname), str(p.mname), str(p.lname)].filter(Boolean);
  let name = parts.join(' ');
  // ชื่อบางรายพิมพ์คำนำหน้าซ้ำไว้ใน FNAME แล้ว ("บริษัท บริษัท …")
  if (pre && str(p.fname)?.startsWith(pre)) name = [str(p.fname), str(p.mname), str(p.lname)].filter(Boolean).join(' ');
  return name || str(p.personid) || '(ไม่มีชื่อ)';
}

/** SYSADDRESSTYPE: 0 ที่อยู่บนเอกสาร · 1 ปัจจุบัน · 2 ตามบัตร · 3 ที่ทำงาน · 4 ที่ส่งของ */
const ADDRESS_KIND = { 0: 'billing', 1: 'other', 2: 'other', 3: 'other', 4: 'shipping' };

// ---------------------------------------------------------------------------
// เขียนลง PostgreSQL แบบเป็นก้อน
// ---------------------------------------------------------------------------

/**
 * INSERT … ON CONFLICT (conflict) DO UPDATE SET update… ทีละ CHUNK แถว
 * คืนแถวที่ RETURNING ทั้งหมด (ทั้งที่เพิ่มใหม่และที่อัปเดต)
 */
async function bulkUpsert(client, table, columns, rows, { conflict, update, returning = ['id'] }) {
  const out = [];
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    const params = [];
    const values = chunk.map((row) => {
      const holders = columns.map((c) => {
        params.push(row[c] === undefined ? null : row[c]);
        return `$${params.length}`;
      });
      return `(${holders.join(', ')})`;
    });
    const q = (c) => `"${c}"`;
    const sql =
      `INSERT INTO ${table} (${columns.map(q).join(', ')}) VALUES ${values.join(', ')}\n` +
      `ON CONFLICT (${conflict.map(q).join(', ')}) DO UPDATE SET ${update.map((c) => `${q(c)} = EXCLUDED.${q(c)}`).join(', ')}\n` +
      `RETURNING ${returning.map(q).join(', ')}`;
    const res = await client.query(sql, params);
    out.push(...res.rows);
  }
  return out;
}

// ---------------------------------------------------------------------------
// อ่านจาก ProMaxx
// ---------------------------------------------------------------------------

async function readSource(query) {
  // อ่านทั้งตารางแล้วกรองในโค้ด — ห้าม WHERE ด้วยคอลัมน์ข้อความ (ดู promaxx-source.mjs)
  const [groupsL1, groupsL2, units, prenameRows, provinces, persons, addresses, items, itemUnits, prices, costs, barcodes, lastPrices] =
    await Promise.all([
      query('SELECT SYSITEMGROUPL1ID, ORDINARY, GROUPNAME FROM ITEMGROUPL1'),
      query('SELECT SYSITEMGROUPL1ID, SYSITEMGROUPL2ID, ORDINARY, GROUPNAME FROM ITEMGROUPL2'),
      query('SELECT SYSUNITID, UNITNAME FROM UNITNAME'),
      query('SELECT SYSPRENAME, PRENAME FROM PRENAME'),
      query('SELECT SYSPROVINCEID, PROVINCENAME FROM PROVINCE'),
      query(`SELECT SYSPERSONID, PERSONTYPE, PERSONID, PERSONSTATUS, SYSPRENAME, FNAME, MNAME, LNAME, TEL, MOBILE, EMAIL,
                    TAXID, FMLPAYMENTCREDITDAY, SYSPERSONPRICELEVEL, FUSEMEMLASTPRICE, FDELETE, COMMENTS, DATEMODIFIED
             FROM PERSON`),
      query(`SELECT SYSPERSONID, SYSADDRESSTYPE, DETAILNO, SYSPRENAME, FNAME, MNAME, LNAME, TAXBRANCHID, CONTACTNAME,
                    ADDRESS1, ADDRESS2, SYSPROVINCEID, ZIPCODE, TEL, MOBILE
             FROM PERSONADDRESS`),
      query(`SELECT SYSITEMID, SYSITEMGROUPL1ID, SYSITEMGROUPL2ID, ITEMID, ITEMNAME, ITEMSHORTNAME, ITEMTYPE, TAXTYPE,
                    FEFFECTSTOCK, FUSED, SUPPLIERNAME, LEGALPRICE, ESTIMATECOST, DATEMODIFIED
             FROM ITEMS`),
      query('SELECT SYSITEMID, SYSUNITID, ORDINARY FROM ITEMUNIT'),
      query('SELECT SYSITEMID, SYSUNITID, LEVELNO, PRICE FROM ITEMPRICELEVEL'),
      query('SELECT SYSBRANCHID, SYSITEMID, LASTAVGCOST FROM ITEMLASTCOSTAVG'),
      query('SELECT SYSITEMID, SYSUNITID, BARCODE FROM ITEMBARCODE'),
      query('SELECT SYSPERSONID, SYSITEMID, SYSUNITID, SYSTRANNO, DATEMODIFY, PRICE FROM PERSONMEMLASTPRICE'),
    ]);
  return { groupsL1, groupsL2, units, prenameRows, provinces, persons, addresses, items, itemUnits, prices, costs, barcodes, lastPrices };
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

async function main() {
  const started = Date.now();
  console.log(`→ นำเข้า ProMaxx เข้าบริษัท ${companyCode}${dryRun ? ' (ทดลอง ไม่บันทึก)' : ''}`);

  const source = await openProMaxx(bakPath, { keep: keepContainer });
  let src;
  try {
    src = await readSource(source.query);
  } finally {
    await source.close();
  }
  console.log(
    `  อ่านได้: กลุ่ม ${src.groupsL1.length}/${src.groupsL2.length} · คู่ค้า ${src.persons.length} · ที่อยู่ ${src.addresses.length}` +
      ` · สินค้า ${src.items.length} · บาร์โค้ด ${src.barcodes.length} · ราคาล่าสุด ${src.lastPrices.length}`
  );

  const prenames = new Map(
    src.prenameRows.filter((r) => r.sysprename > 0 && !/^[-\s]*$/.test(r.prename ?? '')).map((r) => [r.sysprename, str(r.prename)])
  );
  const provinces = new Map(src.provinces.filter((p) => p.sysprovinceid > 0).map((p) => [p.sysprovinceid, provinceName(p.provincename)]));
  const unitNames = new Map(src.units.map((u) => [u.sysunitid, str(u.unitname)]));

  if (dryRun) {
    console.log('  --dry-run: ไม่ได้เขียนอะไรลงฐานข้อมูล');
    return;
  }

  const client = new pg.Client({ connectionString: pgConnectionString(), ssl: sslOptions(), connectionTimeoutMillis: 20_000 });
  await client.connect();

  const counts = {};
  let status = 'success';
  let errorMessage = null;
  let companyId;
  try {
    const company = await client.query('SELECT id, name FROM companies WHERE code = $1', [companyCode]);
    if (!company.rows.length) throw new Error(`ไม่พบบริษัทรหัส ${companyCode} — รัน npm run db:seed:sty ก่อน`);
    companyId = company.rows[0].id;
    const now = new Date();

    await client.query('BEGIN');

    // ---- 1. กลุ่มสินค้า --------------------------------------------------
    const l1Rows = src.groupsL1.map((g) => ({
      id: randomUUID(), companyId, parentId: null,
      name: cut(str(g.groupname) ?? `กลุ่ม ${g.sysitemgroupl1id}`, 150),
      codePrefix: groupPrefix(g.groupname), sortOrder: g.ordinary ?? 0,
      sourceSystem: SOURCE, sourceRef: `L1:${g.sysitemgroupl1id}`, updatedAt: now,
    }));
    const groupCols = ['id', 'companyId', 'parentId', 'name', 'codePrefix', 'sortOrder', 'sourceSystem', 'sourceRef', 'updatedAt'];
    const groupOpts = { conflict: ['companyId', 'sourceSystem', 'sourceRef'], update: ['parentId', 'name', 'codePrefix', 'sortOrder', 'updatedAt'], returning: ['id', 'sourceRef'] };
    const l1Ids = new Map((await bulkUpsert(client, 'item_groups', groupCols, l1Rows, groupOpts)).map((r) => [r.sourceRef, r.id]));
    const l2Rows = src.groupsL2.map((g) => ({
      id: randomUUID(), companyId, parentId: l1Ids.get(`L1:${g.sysitemgroupl1id}`) ?? null,
      name: cut(str(g.groupname) ?? `กลุ่ม ${g.sysitemgroupl2id}`, 150),
      codePrefix: groupPrefix(g.groupname), sortOrder: g.ordinary ?? 0,
      sourceSystem: SOURCE, sourceRef: `L2:${g.sysitemgroupl2id}`, updatedAt: now,
    }));
    const l2Ids = new Map((await bulkUpsert(client, 'item_groups', groupCols, l2Rows, groupOpts)).map((r) => [r.sourceRef, r.id]));
    counts.groups = l1Ids.size + l2Ids.size;

    // ---- 2. คู่ค้า ------------------------------------------------------
    // รายการที่ถูกสร้างเองในระบบนี้ด้วยรหัสเดียวกัน → รับมาเป็นแถวของ ProMaxx (ไม่สร้างซ้ำ)
    const partnerRows = src.persons.map((p) => {
      const credit = parseInt(String(p.fmlpaymentcreditday ?? '').replace(/[^\d]/g, ''), 10);
      return {
        id: randomUUID(), companyId,
        type: p.persontype === 'S' ? 'supplier' : 'customer',
        code: cut(str(p.personid) ?? `P${p.syspersonid}`, 50),
        name: cut(personName(p, prenames), 255),
        taxId: cut(str(p.taxid)?.replace(/[^\d]/g, '') || null, 20),
        phone: cut(str(p.tel), 100), mobile: cut(str(p.mobile), 100), email: cut(str(p.email), 255),
        creditDays: Number.isFinite(credit) ? credit : null,
        priceLevel: p.syspersonpricelevel ?? 0,
        useLastPrice: p.fusememlastprice === 1,
        note: str(p.comments),
        isActive: p.fdelete !== 1 && (p.personstatus ?? 'A') === 'A',
        sourceSystem: SOURCE, sourceRef: String(p.syspersonid), sourceUpdatedAt: p.datemodified ?? null, updatedAt: now,
      };
    });
    await adoptExisting(client, 'partners', companyId, partnerRows, ['type', 'code']);
    const partnerIds = new Map(
      (await bulkUpsert(client, 'partners',
        ['id', 'companyId', 'type', 'code', 'name', 'taxId', 'phone', 'mobile', 'email', 'creditDays', 'priceLevel', 'useLastPrice', 'note', 'isActive', 'sourceSystem', 'sourceRef', 'sourceUpdatedAt', 'updatedAt'],
        partnerRows,
        { conflict: ['companyId', 'sourceSystem', 'sourceRef'],
          update: ['type', 'code', 'name', 'taxId', 'phone', 'mobile', 'email', 'creditDays', 'priceLevel', 'useLastPrice', 'note', 'isActive', 'sourceUpdatedAt', 'updatedAt'],
          returning: ['id', 'sourceRef'] })
      ).map((r) => [r.sourceRef, r.id])
    );
    counts.partners = partnerIds.size;

    // ---- 2b. ที่อยู่ — แถวแรกของที่อยู่บนเอกสารเป็นค่าเริ่มต้น ---------------
    const seenDefault = new Set();
    const addressRows = [...src.addresses]
      .sort((a, b) => a.sysaddresstype - b.sysaddresstype || a.detailno - b.detailno)
      .filter((a) => partnerIds.has(String(a.syspersonid)))
      .map((a) => {
        const partnerId = partnerIds.get(String(a.syspersonid));
        const kind = ADDRESS_KIND[a.sysaddresstype] ?? 'other';
        const isDefault = kind === 'billing' && !seenDefault.has(partnerId);
        if (isDefault) seenDefault.add(partnerId);
        const docName = [prenames.get(a.sysprename), str(a.fname), str(a.mname), str(a.lname)].filter(Boolean).join(' ');
        return {
          id: randomUUID(), partnerId, kind,
          name: cut(docName || null, 255), contactName: cut(str(a.contactname), 255),
          taxBranch: cut(str(a.taxbranchid), 20),
          addressLine: [str(a.address1), str(a.address2)].filter(Boolean).join(' ') || null,
          province: cut(provinces.get(a.sysprovinceid) ?? null, 100),
          postalCode: cut(str(a.zipcode), 10),
          phone: cut([str(a.tel), str(a.mobile)].filter(Boolean).join(', ') || null, 100),
          isDefault, sourceRef: `${a.sysaddresstype}:${a.detailno}`, updatedAt: now,
        };
      });
    await bulkUpsert(client, 'partner_addresses',
      ['id', 'partnerId', 'kind', 'name', 'contactName', 'taxBranch', 'addressLine', 'province', 'postalCode', 'phone', 'isDefault', 'sourceRef', 'updatedAt'],
      addressRows,
      { conflict: ['partnerId', 'sourceRef'], update: ['kind', 'name', 'contactName', 'taxBranch', 'addressLine', 'province', 'postalCode', 'phone', 'isDefault', 'updatedAt'] });
    counts.addresses = addressRows.length;

    // สาขาภาษีของคู่ค้า = สาขาบนที่อยู่ค่าเริ่มต้น
    await client.query(
      `UPDATE partners p SET "taxBranch" = a."taxBranch"
         FROM partner_addresses a
        WHERE a."partnerId" = p.id AND a."isDefault" AND p."companyId" = $1 AND p."sourceSystem" = $2
          AND a."taxBranch" IS DISTINCT FROM p."taxBranch"`,
      [companyId, SOURCE]
    );

    // ---- 3. สินค้า ------------------------------------------------------
    const unitOf = new Map();
    for (const u of [...src.itemUnits].sort((a, b) => (a.ordinary ?? 0) - (b.ordinary ?? 0))) {
      if (!unitOf.has(u.sysitemid)) unitOf.set(u.sysitemid, unitNames.get(u.sysunitid));
    }
    const priceOf = new Map(src.prices.filter((p) => p.levelno === 0).map((p) => [p.sysitemid, money(p.price)]));
    const costOf = new Map(src.costs.filter((c) => c.sysbranchid === 0).map((c) => [c.sysitemid, money(c.lastavgcost)]));

    const itemRows = src.items.map((it) => {
      const avg = costOf.get(it.sysitemid);
      const est = money(it.estimatecost);
      return {
        id: randomUUID(), companyId, itemType: 'product',
        sku: cut(str(it.itemid) ?? `PM${it.sysitemid}`, 50),
        name: cut(str(it.itemname) ?? str(it.itemid) ?? '(ไม่มีชื่อ)', 255),
        unit: cut(unitOf.get(it.sysitemid) ?? 'ชิ้น', 20),
        category: cut(src.groupsL2.find((g) => g.sysitemgroupl2id === it.sysitemgroupl2id)?.groupname?.trim() ?? null, 80),
        quantity: 0, reorderPoint: 0,
        // ต้นทุนเฉลี่ยล่าสุดของ ProMaxx ถ้ามี ไม่งั้นใช้ต้นทุนประมาณที่ตั้งไว้ในบัตรสินค้า
        unitCost: avg && avg > 0 ? avg : est && est > 0 ? est : null,
        groupId: l2Ids.get(`L2:${it.sysitemgroupl2id}`) ?? l1Ids.get(`L1:${it.sysitemgroupl1id}`) ?? null,
        supplierName: cut(str(it.suppliername), 255),
        shortName: cut(str(it.itemshortname), 255),
        salePrice: priceOf.get(it.sysitemid) ?? null,
        legalPrice: money(it.legalprice) || null,
        taxType: it.taxtype === 'N' ? 'N' : 'V',
        tracksStock: it.feffectstock === 1,
        isActive: it.fused === 1,
        sourceSystem: SOURCE, sourceRef: String(it.sysitemid), sourceUpdatedAt: it.datemodified ?? null, updatedAt: now,
      };
    });
    await adoptExisting(client, 'inventory_items', companyId, itemRows, ['sku']);
    const itemIds = new Map(
      (await bulkUpsert(client, 'inventory_items',
        ['id', 'companyId', 'itemType', 'sku', 'name', 'unit', 'category', 'quantity', 'reorderPoint', 'unitCost', 'groupId', 'supplierName', 'shortName', 'salePrice', 'legalPrice', 'taxType', 'tracksStock', 'isActive', 'sourceSystem', 'sourceRef', 'sourceUpdatedAt', 'updatedAt'],
        itemRows,
        { conflict: ['companyId', 'sourceSystem', 'sourceRef'],
          // quantity / reorderPoint ไม่อยู่ในรายการนี้ตั้งใจ — เป็นค่าของระบบนี้
          update: ['itemType', 'sku', 'name', 'unit', 'category', 'unitCost', 'groupId', 'supplierName', 'shortName', 'salePrice', 'legalPrice', 'taxType', 'tracksStock', 'isActive', 'sourceUpdatedAt', 'updatedAt'],
          returning: ['id', 'sourceRef'] })
      ).map((r) => [r.sourceRef, r.id])
    );
    counts.items = itemIds.size;

    // สินค้าที่เคยมาจาก ProMaxx แต่ไม่อยู่ในไฟล์ล่าสุดแล้ว → ปิด ไม่ลบ
    const gone = await client.query(
      `UPDATE inventory_items SET "isActive" = false, "updatedAt" = now()
        WHERE "companyId" = $1 AND "sourceSystem" = $2 AND "isActive" AND NOT ("sourceRef" = ANY($3::text[]))`,
      [companyId, SOURCE, [...itemIds.keys()]]
    );
    counts.itemsDeactivated = gone.rowCount;

    // ---- 4. บาร์โค้ด ----------------------------------------------------
    const barcodeMap = new Map();
    for (const b of src.barcodes) {
      const code = str(b.barcode);
      const itemId = itemIds.get(String(b.sysitemid));
      if (!code || !itemId) continue;
      barcodeMap.set(code, {
        id: randomUUID(), companyId, itemId, barcode: cut(code, 64),
        unitLabel: null, qtyPerScan: 1, sourceSystem: SOURCE,
      });
    }
    await bulkUpsert(client, 'item_barcodes',
      ['id', 'companyId', 'itemId', 'barcode', 'unitLabel', 'qtyPerScan', 'sourceSystem'],
      [...barcodeMap.values()],
      { conflict: ['companyId', 'barcode'], update: ['itemId', 'sourceSystem'] });
    counts.barcodes = barcodeMap.size;

    // ---- 5. ราคาล่าสุดต่อลูกค้า (เก็บรายการที่ใหม่ที่สุดต่อคู่ลูกค้า–สินค้า) ----
    const lastMap = new Map();
    for (const lp of src.lastPrices) {
      const partnerId = partnerIds.get(String(lp.syspersonid));
      const itemId = itemIds.get(String(lp.sysitemid));
      if (!partnerId || !itemId || money(lp.price) === null) continue;
      const key = `${partnerId}:${itemId}`;
      const prev = lastMap.get(key);
      if (prev && prev.lastDate && lp.datemodify && prev.lastDate >= lp.datemodify) continue;
      lastMap.set(key, {
        id: randomUUID(), companyId, partnerId, itemId,
        lastPrice: money(lp.price), lastDate: lp.datemodify ?? null,
        sourceRef: lp.systranno != null ? String(lp.systranno) : null, updatedAt: now,
      });
    }
    await bulkUpsert(client, 'partner_last_prices',
      ['id', 'companyId', 'partnerId', 'itemId', 'lastPrice', 'lastDate', 'sourceRef', 'updatedAt'],
      [...lastMap.values()],
      { conflict: ['partnerId', 'itemId'], update: ['lastPrice', 'lastDate', 'sourceRef', 'updatedAt'] });
    counts.lastPrices = lastMap.size;

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    status = 'failed';
    errorMessage = err.message;
    throw err;
  } finally {
    if (companyId) await writeSyncLog(client, companyId, { status, counts, errorMessage, durationMs: Date.now() - started }).catch((e) => console.warn(`  บันทึก log ไม่สำเร็จ: ${e.message}`));
    await client.end();
  }

  console.log('\n  ผลการนำเข้า');
  console.log(`    กลุ่มสินค้า        ${counts.groups}`);
  console.log(`    คู่ค้า              ${counts.partners}  (ที่อยู่ ${counts.addresses})`);
  console.log(`    สินค้า             ${counts.items}${counts.itemsDeactivated ? `  (ปิดที่หายจาก ProMaxx ${counts.itemsDeactivated})` : ''}`);
  console.log(`    บาร์โค้ด           ${counts.barcodes}`);
  console.log(`    ราคาล่าสุดต่อลูกค้า ${counts.lastPrices}`);
  console.log(`\n✓ เสร็จใน ${((Date.now() - started) / 1000).toFixed(1)} วินาที — ตรวจยอดด้วย npm run check:promaxx -- ${bakPath}`);
}

/**
 * แถวที่สร้างเองในระบบนี้ (sourceSystem ว่าง) แต่ชนคีย์ธรรมชาติกับแถวจาก ProMaxx
 * เช่นสินค้ารหัสเดียวกัน — ผูกเข้ากับ ProMaxx แทนที่จะปล่อยให้ INSERT ชน unique แล้วล้มทั้งรอบ
 */
async function adoptExisting(client, table, companyId, rows, naturalKey) {
  if (!rows.length) return;
  const keyCols = naturalKey.map((c) => `"${c}"`).join(', ');
  const tuples = rows.map((r) => naturalKey.map((c) => r[c]));
  const params = [companyId, SOURCE];
  const values = tuples.map((t, i) => {
    const holders = t.map((v) => {
      params.push(v);
      return `$${params.length}`;
    });
    params.push(rows[i].sourceRef);
    return `(${holders.join(', ')}, $${params.length})`;
  });
  const res = await client.query(
    `UPDATE ${table} t SET "sourceSystem" = $2, "sourceRef" = v.ref
       FROM (VALUES ${values.join(', ')}) AS v(${naturalKey.map((c) => `"${c}"`).join(', ')}, ref)
      WHERE t."companyId" = $1 AND t."sourceSystem" IS NULL AND (${naturalKey.map((c) => `t."${c}" = v."${c}"`).join(' AND ')})
        AND NOT EXISTS (SELECT 1 FROM ${table} x WHERE x."companyId" = $1 AND x."sourceSystem" = $2 AND x."sourceRef" = v.ref)`,
    params
  );
  if (res.rowCount) console.log(`  ผูก ${res.rowCount} แถวที่มีอยู่แล้วใน ${table} (${keyCols}) เข้ากับ ProMaxx`);
}

/** บันทึกผลลง integration_sync_logs ผ่าน external_systems slug "promaxx" */
async function writeSyncLog(client, companyId, { status, counts, errorMessage, durationMs }) {
  const sys = await client.query(
    `INSERT INTO external_systems (id, "companyId", slug, name, mode, "authType", "isActive", "lastSyncAt", "lastSyncStatus", "updatedAt")
     VALUES ($1, $2, 'promaxx', 'ProMaxx (ไฟล์สำรอง .bak)', 'file', 'none', true, now(), $3, now())
     ON CONFLICT ("companyId", slug) DO UPDATE SET "lastSyncAt" = now(), "lastSyncStatus" = EXCLUDED."lastSyncStatus", "updatedAt" = now()
     RETURNING id`,
    [randomUUID(), companyId, status]
  );
  const total = Object.values(counts).reduce((s, n) => s + (Number(n) || 0), 0);
  await client.query(
    `INSERT INTO integration_sync_logs (id, "systemId", resource, status, "recordCount", "durationMs", "errorMessage")
     VALUES ($1, $2, 'master', $3, $4, $5, $6)`,
    [randomUUID(), sys.rows[0].id, status, total, durationMs, errorMessage ?? (status === 'success' ? JSON.stringify(counts) : null)]
  );
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(`\n✗ นำเข้าไม่สำเร็จ: ${err.message}`);
    process.exit(1);
  });
