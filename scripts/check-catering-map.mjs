/**
 * ตรวจแผนการย้ายข้อมูลหม้อโปรดล่วงหน้า โดยไม่ต้องต่อฐานข้อมูลต้นทาง
 *
 *   node scripts/check-catering-map.mjs
 *
 * อ่านโครงตารางต้นทางจากไฟล์ migration ของระบบเดิม (morprod/backend-catering)
 * แล้วเทียบกับตาราง ctr_* จริงบน PostgreSQL เพื่อหาสองปัญหาที่ copyTable
 * ตรวจไม่ได้ตอนรัน:
 *
 *   1. คอลัมน์ต้นทางที่แม็พไม่ตรงชื่อปลายทาง — copyTable จะ "ข้ามไปเงียบ ๆ"
 *      ข้อมูลหายโดยไม่มีข้อความเตือน (บรรทัด 183 ของ lib/pg-copy.mjs)
 *
 *   2. คอลัมน์ปลายทางที่ NOT NULL และไม่มีค่า default แต่ไม่มีใครส่งค่าให้
 *      กรณีนี้ทุกแถวจะ insert ไม่ผ่าน (เจอมาแล้วตอนย้ายรถตู้ — คอลัมน์ updatedAt)
 *
 * รันก่อน npm run import:catering เพื่อไม่ต้องเสียเที่ยวตอนได้สิทธิ์อ่านฐานข้อมูลจริง
 */

import 'dotenv/config';
import { readFileSync, readdirSync } from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { pgClient } from './lib/pg-copy.mjs';

const LEGACY_DIR = path.resolve(
  process.env.CATERING_SOURCE_DIR ??
    'C:/Users/wacha/OneDrive/เดสก์ท็อป/project/office/morprod/backend-catering/database/migrations'
);

// ---------- อ่านโครงตารางต้นทางจากไฟล์ migration ----------

/**
 * แยกคอลัมน์ออกจาก CREATE TABLE / ALTER TABLE ของ MySQL
 * ไล่ไฟล์ตามลำดับเลข migration เพื่อให้ ADD/DROP/CHANGE ทับกันถูกลำดับเหมือนตอนรันจริง
 */
function readLegacySchema(dir) {
  const tables = new Map(); // ชื่อตาราง -> Set ของชื่อคอลัมน์
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();

  for (const file of files) {
    const sql = readFileSync(path.join(dir, file), 'utf8')
      .replace(/--[^\n]*/g, '')
      .replace(/\/\*[\s\S]*?\*\//g, '');

    // CREATE TABLE `x` ( ... );
    const createRe = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?(\w+)`?\s*\(([\s\S]*?)\n\s*\)\s*(?:ENGINE|COMMENT|DEFAULT|;)/gi;
    for (const m of sql.matchAll(createRe)) {
      const [, table, body] = m;
      const cols = new Set();
      for (const line of splitTopLevel(body)) {
        const name = columnName(line);
        if (name) cols.add(name);
      }
      tables.set(table, cols);
    }

    // ALTER TABLE ที่เพิ่ม / ลบ / เปลี่ยนชื่อคอลัมน์ในภายหลัง
    const alterRe = /ALTER\s+TABLE\s+`?(\w+)`?\s+([\s\S]*?);/gi;
    for (const m of sql.matchAll(alterRe)) {
      const [, table, body] = m;
      const cols = tables.get(table);
      if (!cols) continue;
      for (const add of body.matchAll(/ADD\s+(?:COLUMN\s+)?(`?\w+`?\s+\S+)/gi)) {
        const name = columnName(add[1]);
        if (name) cols.add(name);
      }
      for (const drop of body.matchAll(/DROP\s+COLUMN\s+`?(\w+)`?/gi)) cols.delete(drop[1]);
      for (const ren of body.matchAll(/CHANGE\s+(?:COLUMN\s+)?`?(\w+)`?\s+`?(\w+)`?/gi)) {
        cols.delete(ren[1]);
        cols.add(ren[2]);
      }
      for (const ren of body.matchAll(/RENAME\s+COLUMN\s+`?(\w+)`?\s+TO\s+`?(\w+)`?/gi)) {
        cols.delete(ren[1]);
        cols.add(ren[2]);
      }
    }

    // RENAME TABLE a TO b
    for (const m of sql.matchAll(/RENAME\s+TABLE\s+`?(\w+)`?\s+TO\s+`?(\w+)`?/gi)) {
      if (tables.has(m[1])) {
        tables.set(m[2], tables.get(m[1]));
        tables.delete(m[1]);
      }
    }
  }

  return tables;
}

/**
 * แยกรายการในวงเล็บของ CREATE TABLE
 *
 * ต้องข้ามทั้งวงเล็บซ้อน (DECIMAL(12,2), ENUM('kg','ml')) และข้อความในเครื่องหมายคำพูด
 * เพราะคอมเมนต์ภาษาไทยหลายอันมีทั้งจุลภาคและวงเล็บอยู่ข้างใน เช่น COMMENT 'ราคา (บาท), รวม VAT'
 * ถ้าไม่ข้าม วงเล็บในข้อความจะทำให้ระดับความลึกเพี้ยนแล้วตัดผิดที่ทั้งไฟล์
 */
function splitTopLevel(body) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let buf = '';

  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];

    if (quote) {
      buf += ch;
      if (ch === '\\') {
        buf += body[i + 1] ?? '';
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      buf += ch;
      continue;
    }
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(buf);
      buf = '';
      continue;
    }
    buf += ch;
  }
  parts.push(buf);
  return parts;
}

/** ชนิดข้อมูลของ MySQL ที่ใช้ยืนยันว่าบรรทัดนั้นเป็นนิยามคอลัมน์จริง ไม่ใช่ index หรือ constraint */
const TYPE_WORDS = new RegExp(
  '^(?:tiny|small|medium|big)?(?:int|integer|text|blob)\\b|' +
    '^(?:var)?char\\b|^varbinary\\b|^binary\\b|^bool(?:ean)?\\b|^bit\\b|' +
    '^dec(?:imal)?\\b|^numeric\\b|^float\\b|^double\\b|^real\\b|' +
    '^date(?:time)?\\b|^time(?:stamp)?\\b|^year\\b|^enum\\b|^set\\b|^json\\b|^uuid\\b',
  'i'
);

/**
 * ชื่อคอลัมน์จากนิยามหนึ่งบรรทัด คืน null ถ้าบรรทัดนั้นไม่ใช่คอลัมน์
 *
 * เช็คว่าโทเคนถัดจากชื่อเป็นชนิดข้อมูลจริง เพื่อไม่ให้คำแรกของ CONSTRAINT / KEY /
 * ข้อความที่ขึ้นบรรทัดใหม่ กลายเป็นชื่อคอลัมน์ปลอม
 */
function columnName(line) {
  const def = line.trim();
  if (!def) return null;
  if (/^(PRIMARY|UNIQUE|KEY|INDEX|CONSTRAINT|FOREIGN|CHECK|FULLTEXT|SPATIAL)\b/i.test(def)) return null;

  const m = def.match(/^`(\w+)`\s+(\S+)/) ?? def.match(/^(\w+)\s+(\S+)/);
  if (!m) return null;
  return TYPE_WORDS.test(m[2]) ? m[1] : null;
}

// ---------- ดึงแผนการย้ายจากสคริปต์จริง ----------

/**
 * import-catering.mjs ต่อฐานข้อมูลทันทีที่โหลด จึงดึง PLAN ด้วยการอ่านไฟล์
 * แล้ว eval เฉพาะ literal ของ PLAN — ทำให้ตัวตรวจกับตัวย้ายใช้แผนชุดเดียวกันเสมอ
 */
async function readPlan() {
  const file = path.resolve('scripts/import-catering.mjs');
  const src = readFileSync(file, 'utf8');
  const start = src.indexOf('const PLAN = [');
  const end = src.indexOf('\n];', start);
  if (start === -1 || end === -1) throw new Error('หา PLAN ใน import-catering.mjs ไม่เจอ');
  const literal = src.slice(start + 'const PLAN = '.length, end + 2);

  // ตัวแปลงแถวทุกตัวที่ PLAN อ้างถึง ต้องมีคู่จำลองที่นี่ด้วย ไม่งั้น eval พัง
  // และตัวจำลองต้องเติมคอลัมน์ชุดเดียวกับของจริง เพื่อให้การตรวจ NOT NULL ตรงความเป็นจริง
  const withCompany = (row) => ({ ...row, companyId: 'x' });
  const withMaterialFromLot = (row) => ({ ...row, companyId: 'x', materialId: 1 });

  return new Function(
    'withCompany',
    'withMaterialFromLot',
    `return ${literal};`
  )(withCompany, withMaterialFromLot);
}

const autoRename = (columns) =>
  Object.fromEntries(columns.map((c) => [c, c.replace(/_([a-z])/g, (_, x) => x.toUpperCase())]));

// ---------- เทียบกับตารางจริงบน PostgreSQL ----------

const target = await pgClient(process.env.DATABASE_URL, { rejectUnauthorized: false });
const { rows: pgCols } = await target.query(
  `SELECT table_name, column_name, is_nullable, column_default
     FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name LIKE 'ctr\\_%'`
);
const pgTables = new Map();
for (const r of pgCols) {
  if (!pgTables.has(r.table_name)) pgTables.set(r.table_name, new Map());
  pgTables.get(r.table_name).set(r.column_name, r);
}

const legacy = readLegacySchema(LEGACY_DIR);
const PLAN = await readPlan();

console.log('\n=== ตรวจแผนย้ายข้อมูลหม้อโปรด ===\n');
console.log(`  ตารางต้นทางที่อ่านได้จาก migration : ${legacy.size}`);
console.log(`  ตาราง ctr_* บน PostgreSQL          : ${pgTables.size}`);
console.log(`  ตารางในแผนย้าย                     : ${PLAN.length}\n`);

let problems = 0;
const note = (icon, msg) => {
  console.log(`  ${icon} ${msg}`);
  if (icon === '✗') problems += 1;
};

for (const step of PLAN) {
  const sourceCols = legacy.get(step.from);
  const targetCols = pgTables.get(step.to);
  const issues = [];

  if (!sourceCols) {
    issues.push(['✗', `ไม่พบตาราง \`${step.from}\` ในไฟล์ migration ของระบบเดิม`]);
  }
  if (!targetCols) {
    issues.push(['✗', `ไม่พบตาราง ${step.to} บน PostgreSQL`]);
  }

  if (sourceCols && targetCols) {
    const rename = autoRename(step.columns ?? []);
    const skip = new Set(step.skip ?? []);
    // transform ของบางตารางเติมคอลัมน์เอง (เช่น companyId, status)
    const supplied = new Set(Object.keys(step.transform ? step.transform({}) : {}));

    // 1. คอลัมน์ต้นทางที่จะหายไปเงียบ ๆ
    const lost = [];
    for (const col of sourceCols) {
      if (skip.has(col)) continue;
      const mapped = rename[col] ?? col;
      if (!targetCols.has(mapped)) lost.push(`${col}→${mapped}`);
    }
    if (lost.length) {
      issues.push(['✗', `คอลัมน์ที่จะหายไปเงียบ ๆ (${lost.length}): ${lost.join(', ')}`]);
    }

    // 2. คอลัมน์ปลายทางที่บังคับให้มีค่า แต่ไม่มีใครส่งค่าให้
    const filled = new Set([...sourceCols].filter((c) => !skip.has(c)).map((c) => rename[c] ?? c));
    for (const s of supplied) filled.add(s);
    const missing = [];
    for (const [name, col] of targetCols) {
      if (col.is_nullable === 'YES' || col.column_default) continue;
      if (!filled.has(name)) missing.push(name);
    }
    if (missing.length) {
      issues.push(['✗', `คอลัมน์ NOT NULL ที่ไม่มีค่าส่งให้ (${missing.length}): ${missing.join(', ')}`]);
    }
  }

  if (issues.length === 0) {
    console.log(`✓ ${step.from.padEnd(28)} → ${step.to}`);
  } else {
    console.log(`✗ ${step.from.padEnd(28)} → ${step.to}`);
    for (const [icon, msg] of issues) note(icon, msg);
  }
}

/**
 * ตารางต้นทางที่ตั้งใจไม่ย้าย พร้อมเหตุผล
 * แยกจาก "ยังไม่ได้พิจารณา" เพื่อไม่ให้ตารางที่ลืมย้ายจริง ๆ ปนอยู่ในรายการเดียวกัน
 */
const INTENTIONALLY_SKIPPED = {
  roles: 'ระบบนี้ใช้ role ของตัวเอง (lib/rbac.js)',
  users: 'บัญชีผู้ใช้รวมศูนย์ที่ตาราง users ของระบบนี้แล้ว',
  user_roles: 'ผูก role กับผู้ใช้ผ่านคอลัมน์ users.role ของระบบนี้',
  refresh_tokens: 'ใช้ตาราง refresh_tokens ของระบบนี้ (หมุนโทเคน + ตรวจการใช้ซ้ำ)',
  audit_logs: 'ใช้ตาราง audit_logs ของระบบนี้',
  quotation_statuses: 'สถานะใบเสนอราคาเก็บเป็นข้อความบนแถวแล้ว ไม่ต้องมีตาราง lookup',
  notification_templates: 'ใช้ระบบแจ้งเตือนของระบบนี้ (LINE + ในระบบ)',
  notifications: 'ใช้ระบบแจ้งเตือนของระบบนี้',
};

const planned = new Set(PLAN.map((s) => s.from));
const unplanned = [...legacy.keys()].filter((t) => !planned.has(t));
const forgotten = unplanned.filter((t) => !(t in INTENTIONALLY_SKIPPED));

if (unplanned.length) {
  console.log('\nตารางต้นทางที่ไม่ได้ย้าย');
  for (const t of unplanned) {
    const reason = INTENTIONALLY_SKIPPED[t];
    console.log(`  ${reason ? '·' : '✗'} ${t.padEnd(24)} ${reason ?? 'ยังไม่ได้พิจารณาว่าจะย้ายหรือไม่'}`);
  }
}
problems += forgotten.length;

console.log(
  problems === 0
    ? '\n✓ แผนย้ายตรงกับโครงตารางทั้งสองฝั่ง พร้อมรันเมื่อเปิดสิทธิ์อ่านฐานข้อมูลต้นทาง\n'
    : `\n✗ พบ ${problems} จุดที่ต้องแก้ก่อนย้ายข้อมูลจริง\n`
);

await target.end();
if (problems > 0) process.exitCode = 1;
