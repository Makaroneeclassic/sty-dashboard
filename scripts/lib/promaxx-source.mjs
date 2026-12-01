/**
 * เปิดไฟล์สำรองของ ProMaxx (.bak) เพื่ออ่านอย่างเดียว
 *
 * ไฟล์ .bak ที่ ProMaxx สำรองทุกวันคือฐานข้อมูล Firebird 2.5 (ODS 11.2, UTF8) ทั้งก้อน
 * ที่มีหัว "SeniorSoft90" (UTF-16LE) 24 ไบต์ต่อข้างหน้า ตัดหัวออกแล้วเปิดด้วย
 * Firebird 2.5 ได้เลย — ไม่ต้องเปิดโปรแกรม ProMaxx และไม่แตะไฟล์ต้นฉบับ
 *
 * ขั้นตอน:
 *   1. ตรวจหัวไฟล์ + ขนาดหน้า + เวอร์ชัน ODS — ถ้า ProMaxx เปลี่ยนรูปแบบไฟล์จะหยุด
 *      พร้อมข้อความชัดเจน แทนที่จะนำเข้าข้อมูลเพี้ยน
 *   2. คัดลอกโดยตัด 24 ไบต์แรกไปไว้ในโฟลเดอร์ชั่วคราว
 *   3. รัน Firebird 2.5 ใน Docker (jacobalberty/firebird:2.5-ss) ผูกพอร์ตกับ 127.0.0.1 เท่านั้น
 *   4. แก้ collation ในสำเนา (ดูด้านล่าง) แล้วต่อด้วย node-firebird
 *
 * เรื่อง collation: ฐานถูกสร้างบน Windows ด้วย ICU ที่มากับ Firebird ซึ่งไม่ได้บันทึก
 * COLL-VERSION ไว้ในตาราง RDB$COLLATIONS ส่วน Firebird บน Linux ใช้ ICU ของระบบ แล้ว
 * ปฏิเสธ UNICODE_CI ว่า "not installed" ทุกครั้งที่แตะคอลัมน์ข้อความ — ทางแก้คือเขียน
 * COLL-VERSION ของ ICU ในคอนเทนเนอร์ลงในสำเนา (ค่าจริงอ่านจากฐานเปล่าที่สร้างใหม่ในคอนเทนเนอร์)
 *
 * ข้อควรระวังที่ตามมา: index ของคอลัมน์ข้อความถูกสร้างด้วย ICU คนละเวอร์ชัน การค้นแบบ
 * `WHERE PERSONTYPE = 'S'` ที่วิ่งผ่าน index จึงอาจได้ผลว่างทั้งที่มีข้อมูล ผู้เรียกต้อง
 * อ่านทั้งตารางแล้วกรองในโค้ด หรือกรองด้วยคอลัมน์ตัวเลขเท่านั้น
 */

import { execFileSync } from 'child_process';
import { createReadStream, createWriteStream, openSync, readSync, closeSync, statSync, chmodSync, writeFileSync, rmSync, mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { pipeline } from 'stream/promises';
import Firebird from 'node-firebird';

const HEADER = Buffer.from('SeniorSoft90', 'utf16le'); // 24 ไบต์
const FB_IMAGE = process.env.PROMAXX_FB_IMAGE || 'jacobalberty/firebird:2.5-ss';
const FB_PASSWORD = 'masterkey'; // คอนเทนเนอร์ชั่วคราว ผูกกับ 127.0.0.1 เท่านั้น
const ISQL = '/usr/local/firebird/bin/isql';

/**
 * ตรวจว่าเป็นไฟล์สำรอง ProMaxx ที่อ่านได้ — คืน { pageSize, ods } หรือโยน error
 */
export function inspectBak(path) {
  const fd = openSync(path, 'r');
  const buf = Buffer.alloc(64);
  readSync(fd, buf, 0, 64, 0);
  closeSync(fd);

  if (!buf.subarray(0, HEADER.length).equals(HEADER)) {
    throw new Error(`${path} ไม่ใช่ไฟล์สำรองของ ProMaxx (ไม่พบหัว "SeniorSoft90")`);
  }
  const page = buf.subarray(HEADER.length);
  // หน้าแรกของฐาน Firebird ต้องเป็น header page (ชนิด 1)
  if (page[0] !== 1) throw new Error('หลังหัว SeniorSoft90 ไม่ใช่ header page ของ Firebird — รูปแบบไฟล์อาจเปลี่ยนไป');
  const pageSize = page.readUInt16LE(16);
  const ods = page.readUInt16LE(18) & 0x7fff;
  if (ods !== 11) {
    throw new Error(`ฐานข้อมูลเป็น ODS ${ods} แต่สคริปต์รองรับเฉพาะ ODS 11 (Firebird 2.5) — ProMaxx อาจอัปเดตเวอร์ชัน`);
  }
  if (![4096, 8192, 16384].includes(pageSize)) throw new Error(`ขนาดหน้า ${pageSize} ไม่ถูกต้อง`);
  return { pageSize, ods, size: statSync(path).size };
}

function docker(args, opts = {}) {
  return execFileSync('docker', args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], ...opts });
}

function isql(container, sql, database = '') {
  const args = ['exec', '-i', container, ISQL, '-u', 'SYSDBA', '-p', FB_PASSWORD, '-ch', 'UTF8'];
  if (database) args.push(database);
  return docker(args, { input: sql });
}

async function waitForServer(container, timeoutMs = 90_000) {
  const started = Date.now();
  let lastErr;
  while (Date.now() - started < timeoutMs) {
    try {
      isql(container, "create database '/tmp/probe.fdb' default character set utf8;\n");
      return;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  throw new Error(`Firebird ในคอนเทนเนอร์ไม่พร้อมภายใน ${timeoutMs / 1000} วินาที: ${lastErr?.stderr || lastErr?.message}`);
}

/** COLL-VERSION ของ ICU ในคอนเทนเนอร์ — อ่านจากฐานเปล่าที่ waitForServer สร้างไว้ */
function containerCollVersion(container) {
  const out = isql(
    container,
    'set list on; set blob all;\nselect rdb$specific_attributes from rdb$collations where rdb$character_set_id = 4 and rdb$collation_id = 3;\n',
    '/tmp/probe.fdb'
  );
  const m = out.match(/COLL-VERSION=[\d.]+/);
  if (!m) throw new Error(`อ่าน COLL-VERSION จากคอนเทนเนอร์ไม่ได้:\n${out}`);
  return m[0];
}

/**
 * เปิดไฟล์ .bak — คืน { query(sql, params?), info, close() }
 *
 * @param {string} bakPath
 * @param {{ port?: number, keep?: boolean, log?: (msg:string)=>void }} opts
 */
export async function openProMaxx(bakPath, { port = Number(process.env.PROMAXX_FB_PORT) || 3051, keep = false, log = console.log } = {}) {
  const src = resolve(bakPath);
  const info = inspectBak(src);
  log(`  ไฟล์ ${src} (${(info.size / 1048576).toFixed(1)} MB, ODS ${info.ods}, หน้า ${info.pageSize})`);

  try {
    docker(['info', '--format', '{{.ServerVersion}}']);
  } catch {
    throw new Error('ต่อ Docker ไม่ได้ — เปิด Docker ก่อน (สคริปต์ใช้ Firebird 2.5 ในคอนเทนเนอร์)');
  }

  const dir = mkdtempSync(join(tmpdir(), 'promaxx-'));
  chmodSync(dir, 0o777); // ผู้ใช้ firebird ในคอนเทนเนอร์ต้องเขียนไฟล์ได้ (Firebird เปิดแบบอ่านเขียนเสมอ)
  const fdb = join(dir, 'promaxx.fdb');
  await pipeline(createReadStream(src, { start: HEADER.length }), createWriteStream(fdb));
  chmodSync(fdb, 0o666);

  const container = `promaxx-import-${process.pid}`;
  let db = null;

  const close = async () => {
    if (db) await new Promise((r) => db.detach(() => r()));
    db = null;
    if (!keep) {
      try { docker(['rm', '-f', container]); } catch { /* ไม่มีคอนเทนเนอร์แล้ว */ }
      rmSync(dir, { recursive: true, force: true });
    } else {
      log(`  เก็บคอนเทนเนอร์ ${container} ไว้ (พอร์ต ${port}) ฐานอยู่ที่ /data/promaxx.fdb`);
    }
  };

  try {
    log(`  เปิด Firebird 2.5 (${FB_IMAGE}) ที่ 127.0.0.1:${port}`);
    docker([
      'run', '-d', '--name', container, '--platform', 'linux/amd64',
      '-e', `ISC_PASSWORD=${FB_PASSWORD}`,
      '-v', `${dir}:/data`,
      '-p', `127.0.0.1:${port}:3050`,
      FB_IMAGE,
    ]);
    await waitForServer(container);

    const collVersion = containerCollVersion(container);
    writeFileSync(
      join(dir, 'patch.sql'),
      `update rdb$collations set rdb$specific_attributes = '${collVersion}' where rdb$character_set_id = 4 and rdb$collation_id in (3, 4) and rdb$specific_attributes is null;\ncommit;\n`
    );
    docker(['exec', container, ISQL, '-u', 'SYSDBA', '-p', FB_PASSWORD, '/data/promaxx.fdb', '-i', '/data/patch.sql']);

    db = await Firebird.attachAsync({
      host: '127.0.0.1',
      port,
      database: '/data/promaxx.fdb',
      user: 'SYSDBA',
      password: FB_PASSWORD,
      lowercase_keys: true,
      blobAsText: true,
      encoding: 'UTF8',
    });
  } catch (err) {
    await close();
    throw err;
  }

  const query = (sql, params = []) =>
    new Promise((ok, fail) => db.query(sql, params, (err, rows) => (err ? fail(err) : ok(rows ?? []))));

  return { query, info, close };
}
