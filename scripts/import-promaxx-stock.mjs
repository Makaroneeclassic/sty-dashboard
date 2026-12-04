/**
 * ยกยอดคงเหลือจาก ProMaxx (.bak) เข้าคลังเป็นยอดตั้งต้น — ใช้ระหว่างทดสอบระบบ
 *
 *   npm run import:promaxx-stock -- <ไฟล์.bak> [--company STY] [--dry-run] [--keep-negative] [--force]
 *   npm run import:promaxx-stock -- --undo [--company STY]
 *
 * ต่อฐานจริงจากเครื่องไม่ได้ (External Port ปิด) → แยกเป็นสองขั้น ไม่ต้องเปิดฐานออกเน็ต:
 *   เครื่องที่มี Docker:   npm run import:promaxx-stock -- <ไฟล์.bak> --export-json scripts/data/promaxx-onhand.json
 *   Terminal ของแอปบน Dokploy (cd /app):
 *                          node scripts/import-promaxx-stock.mjs --from-json scripts/data/promaxx-onhand.json [--dry-run]
 *
 * ทำไมไม่ได้ทำตอนย้ายข้อมูลรอบแรก: ยอดใน ProMaxx ติดลบราว 580 รายการ (ขายของที่ไม่เคยรับเข้า)
 * จึงเชื่อไม่ได้ — ยอดจริงของวันเริ่มใช้งานต้องนับที่ /stock-count (ดู docs/STY-PROMAXX.md)
 * สคริปต์นี้มีไว้ให้มีตัวเลขทดสอบระหว่างรอ แล้วถอนออกได้ทั้งก้อนด้วย --undo
 *
 * ProMaxx ไม่เก็บยอดคงเหลือเป็นตาราง (ITEMONWAREHOUSE/ITEMONBRANCH ว่าง) — คิดจากเอกสาร:
 *   ยอด = Σ VOUCHER.FSTOCKMAIN (+1 รับเข้า · −1 ส่งออก · 0 ไม่กระทบ) × TRANDETAILITEM.BASEQUANTITY
 *   เฉพาะเอกสารที่ไม่ถูกยกเลิก (TRANS.FCANCEL = 0)
 *
 * วิธีบันทึก: เพิ่มยอดเข้าไปบนยอดปัจจุบัน (ไม่ใช่ตั้งทับ) เป็น stock_movements ชนิด adjust
 * ที่มี sourceDocType = 'promaxx_opening' — ผลรวมของ movements ยังเท่ากับ quantity เสมอ
 * และ --undo ลบแถวชุดนี้พร้อมหักยอดคืนได้ตรงตัว โดยไม่กระทบการขาย/รับของที่ทดสอบไปแล้ว
 *
 * ยอดที่ติดลบใส่เป็น 0 (ไม่ลงรายการ) เว้นแต่สั่ง --keep-negative
 */

process.env.TZ = 'Asia/Bangkok';

import 'dotenv/config';
import { randomUUID } from 'crypto';
import { basename } from 'path';
import { readFileSync, writeFileSync } from 'fs';
import { connect, bulkInsert } from './lib/pg-bulk.mjs';

const SOURCE = 'promaxx';
const DOC_TYPE = 'promaxx_opening';

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const option = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const companyCode = option('--company', 'STY');
const dryRun = flag('--dry-run');
const keepNegative = flag('--keep-negative');
const force = flag('--force');
const undoOnly = flag('--undo');
const exportJson = option('--export-json', null);
const fromJson = option('--from-json', null);
const bakArg = argv.find(
  (a, i) => !a.startsWith('--') && !['--company', '--export-json', '--from-json'].includes(argv[i - 1])
);

if (!bakArg && !undoOnly && !fromJson) {
  console.error(
    'วิธีใช้: npm run import:promaxx-stock -- <ไฟล์.bak> [--company STY] [--dry-run] [--keep-negative] [--force]\n' +
      '        npm run import:promaxx-stock -- --undo [--company STY]'
  );
  process.exit(1);
}

const round2 = (n) => Math.round(n * 100) / 100;

/** ยอดคงเหลือต่อ SYSITEMID จากเอกสารใน ProMaxx */
async function readOnHand(path) {
  // โหลดตอนใช้ — บนเซิร์ฟเวอร์ (--from-json) ไม่ต้องมี Docker/Firebird
  const { openProMaxx } = await import('./lib/promaxx-source.mjs');
  const src = await openProMaxx(path);
  try {
    const [vouchers, trans, details] = await Promise.all([
      src.query('SELECT SYSVOUCHERID, FSTOCKMAIN FROM VOUCHER'),
      src.query('SELECT SYSTRANNO, SYSVOUCHERID, FCANCEL FROM TRANS'),
      src.query('SELECT SYSTRANNO, SYSITEMID, QUANTITY, BASEQUANTITY FROM TRANDETAILITEM'),
    ]);
    const sign = new Map(vouchers.map((v) => [v.sysvoucherid, Number(v.fstockmain) || 0]));
    const head = new Map(trans.map((t) => [t.systranno, t]));
    const onHand = new Map();
    for (const d of details) {
      const t = head.get(d.systranno);
      if (!t || t.fcancel) continue;
      const s = sign.get(t.sysvoucherid) ?? 0;
      if (!s || d.sysitemid == null) continue;
      const qty = Number(d.basequantity ?? d.quantity) || 0;
      onHand.set(String(d.sysitemid), (onHand.get(String(d.sysitemid)) ?? 0) + s * qty);
    }
    return onHand;
  } finally {
    await src.close();
  }
}

/** ถอนยอดยกมาชุดเดิมทั้งหมด — คืนจำนวนรายการที่ถอน */
async function undo(client, companyId) {
  const { rows } = await client.query(
    `SELECT "itemId", SUM(quantity)::numeric AS q FROM stock_movements
      WHERE "companyId" = $1 AND "sourceDocType" = $2 GROUP BY "itemId"`,
    [companyId, DOC_TYPE]
  );
  if (rows.length === 0) return 0;
  await client.query(
    `UPDATE inventory_items i SET quantity = i.quantity - m.q, "updatedAt" = now()
       FROM (SELECT "itemId", SUM(quantity) AS q FROM stock_movements
              WHERE "companyId" = $1 AND "sourceDocType" = $2 GROUP BY "itemId") m
      WHERE i.id = m."itemId"`,
    [companyId, DOC_TYPE]
  );
  await client.query(`DELETE FROM stock_movements WHERE "companyId" = $1 AND "sourceDocType" = $2`, [companyId, DOC_TYPE]);
  return rows.length;
}

async function main() {
  console.log(`→ ยกยอดคงเหลือจาก ProMaxx เข้าบริษัท ${companyCode}${dryRun ? ' (ทดลอง ไม่บันทึก)' : ''}${undoOnly ? ' — ถอนยอดยกมา' : ''}`);

  let onHand = null;
  let sourceName = null;
  if (fromJson) {
    const data = JSON.parse(readFileSync(fromJson, 'utf8'));
    onHand = new Map(Object.entries(data.onHand).map(([k, v]) => [k, Number(v)]));
    sourceName = data.source;
    console.log(`  อ่านยอดจาก ${fromJson} (${onHand.size} สินค้า · คำนวณจาก ${data.source} เมื่อ ${data.generatedAt})`);
  } else if (!undoOnly) {
    onHand = await readOnHand(bakArg);
    sourceName = basename(bakArg);
  }

  if (exportJson) {
    const out = Object.fromEntries([...onHand].filter(([, q]) => round2(q) !== 0).map(([k, q]) => [k, round2(q)]));
    writeFileSync(
      exportJson,
      JSON.stringify({ source: sourceName, generatedAt: new Date().toISOString(), onHand: out }, null, 0) + '\n'
    );
    console.log(`✓ เขียนยอด ${Object.keys(out).length} สินค้าลง ${exportJson} — ไม่ได้แตะฐานข้อมูล`);
    return;
  }

  const client = await connect();
  try {
    const co = await client.query('SELECT id FROM companies WHERE code = $1', [companyCode]);
    if (!co.rows[0]) throw new Error(`ไม่พบบริษัทรหัส ${companyCode}`);
    const companyId = co.rows[0].id;

    const existing = await client.query(
      `SELECT count(*)::int AS n FROM stock_movements WHERE "companyId" = $1 AND "sourceDocType" = $2`,
      [companyId, DOC_TYPE]
    );

    if (undoOnly) {
      if (dryRun) {
        console.log(`  จะถอน ${existing.rows[0].n} รายการ (--dry-run ไม่ได้ถอนจริง)`);
        return;
      }
      await client.query('BEGIN');
      const n = await undo(client, companyId);
      await client.query('COMMIT');
      console.log(`✓ ถอนยอดยกมาแล้ว ${n} สินค้า`);
      return;
    }

    if (existing.rows[0].n > 0 && !force) {
      throw new Error(
        `ยกยอดไปแล้ว (${existing.rows[0].n} รายการ) — สั่ง --undo เพื่อถอนก่อน หรือใส่ --force เพื่อถอนแล้วยกใหม่ในคำสั่งเดียว`
      );
    }

    const items = await client.query(
      `SELECT id, "sourceRef", quantity, "unitCost", "tracksStock" FROM inventory_items
        WHERE "companyId" = $1 AND "sourceSystem" = $2 AND "deletedAt" IS NULL`,
      [companyId, SOURCE]
    );

    let positive = 0;
    let negative = 0;
    let negativeKept = 0;
    let notTracked = 0;
    let unmapped = 0;
    const byRef = new Map(items.rows.map((r) => [r.sourceRef, r]));
    for (const ref of onHand.keys()) if (!byRef.has(ref)) unmapped++;

    const reference = `ยอดยกมาจาก ProMaxx (${sourceName})`;
    const rows = [];
    for (const item of items.rows) {
      const raw = round2(onHand.get(item.sourceRef) ?? 0);
      if (!raw) continue;
      if (!item.tracksStock) {
        notTracked++;
        continue;
      }
      if (raw < 0) {
        negative++;
        if (!keepNegative) continue;
        negativeKept++;
      } else positive++;
      rows.push({
        id: randomUUID(),
        companyId,
        itemId: item.id,
        movement: 'adjust',
        quantity: raw,
        unitCostAtMove: item.unitCost,
        reference,
        note: 'ทดสอบระบบ — ถอนได้ด้วย npm run import:promaxx-stock -- --undo',
        sourceDocType: DOC_TYPE,
      });
    }

    console.log(
      `  สินค้าในระบบ ${items.rows.length} · ยอดบวก ${positive} · ติดลบ ${negative}` +
        `${keepNegative ? ` (ลงตามจริง ${negativeKept})` : ' (ใส่เป็น 0)'} · ไม่ตัดสต็อก ${notTracked}` +
        ` · ไม่พบในระบบ ${unmapped}`
    );
    console.log(`  จะลงรายการปรับยอด ${rows.length} สินค้า`);

    if (dryRun) {
      console.log('  --dry-run: ไม่ได้เขียนอะไรลงฐานข้อมูล');
      return;
    }

    await client.query('BEGIN');
    try {
      if (existing.rows[0].n > 0) console.log(`  ถอนยอดยกมาเดิม ${await undo(client, companyId)} สินค้า`);
      await bulkInsert(
        client,
        'stock_movements',
        ['id', 'companyId', 'itemId', 'movement', 'quantity', 'unitCostAtMove', 'reference', 'note', 'sourceDocType'],
        rows
      );
      await client.query(
        `UPDATE inventory_items i SET quantity = i.quantity + m.quantity, "updatedAt" = now()
           FROM stock_movements m
          WHERE m."itemId" = i.id AND m."companyId" = $1 AND m."sourceDocType" = $2`,
        [companyId, DOC_TYPE]
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }
    console.log(`✓ ยกยอดแล้ว ${rows.length} สินค้า — ถอนได้ด้วย: npm run import:promaxx-stock -- --undo`);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(`✗ ${err.message}`);
  process.exit(1);
});
