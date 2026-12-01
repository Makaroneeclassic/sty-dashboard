/**
 * ตรวจการเชื่อมต่อฐานข้อมูลทั้งหมดที่ระบบใช้
 *
 *   node scripts/check-db.mjs
 *
 * รันก่อนย้ายข้อมูลเพื่อดูว่าติดตรงไหน — แยกให้ชัดระหว่าง
 * "เครือข่ายไปไม่ถึง" (firewall / trusted sources) กับ "ต่อได้แต่ล็อกอินไม่ผ่าน"
 * ซึ่งแก้คนละทาง
 */

import 'dotenv/config';
import net from 'net';
import { readFileSync } from 'fs';
import pg from 'pg';
import mysql from 'mysql2/promise';

const line = (label, value) => console.log(`  ${label.padEnd(30)} ${value}`);

/** ทดสอบว่า TCP ไปถึงปลายทางไหม แยกจากเรื่อง credential */
function tcpProbe(host, port, timeout = 8000) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    const done = (ok, reason) => {
      socket.destroy();
      resolve({ ok, reason });
    };
    socket.setTimeout(timeout);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false, 'timeout — ปลายทางไม่ตอบ'));
    socket.once('error', (e) => done(false, e.code ?? e.message));
    socket.connect(port, host);
  });
}

async function publicIp() {
  try {
    const res = await fetch('https://api.ipify.org?format=json', { signal: AbortSignal.timeout(8000) });
    return (await res.json()).ip;
  } catch {
    return 'ตรวจไม่ได้';
  }
}

function ssl() {
  const caPath = process.env.DATABASE_CA_CERT;
  if (caPath) {
    try {
      return { ca: readFileSync(caPath, 'utf8'), rejectUnauthorized: true };
    } catch {
      /* ตกไปใช้แบบไม่ตรวจใบรับรอง */
    }
  }
  return { rejectUnauthorized: false };
}

console.log('\n=== ตรวจการเชื่อมต่อฐานข้อมูล ===\n');
line('IP ขาออกของเครื่องนี้', await publicIp());
console.log('');

// ---------- PostgreSQL (ปลายทาง) ----------
console.log('PostgreSQL (cloud db ปลายทาง)');
const pgUrl = process.env.DATABASE_URL;
if (!pgUrl) {
  line('สถานะ', '✗ ยังไม่ได้ตั้ง DATABASE_URL');
} else {
  const u = new URL(pgUrl);
  line('host', `${u.hostname}:${u.port}`);
  line('database', u.pathname.replace(/^\//, ''));

  const probe = await tcpProbe(u.hostname, Number(u.port));
  line('TCP', probe.ok ? '✓ ถึงปลายทาง' : `✗ ${probe.reason}`);

  if (!probe.ok) {
    console.log('');
    console.log('  → เครือข่ายไปไม่ถึง ไม่ใช่เรื่องรหัสผ่าน');
    console.log('    เพิ่ม IP ด้านบนใน DigitalOcean → Databases → คลัสเตอร์ → Settings → Trusted Sources');
  } else {
    // ตัด sslmode ออกจาก URL — pg เวอร์ชันใหม่ตีความ require เป็น verify-full
    // แล้วทับตัวเลือก ssl ที่ส่งเข้ามา ทำให้ต่อ DigitalOcean ไม่ได้
    const clean = new URL(pgUrl);
    clean.searchParams.delete('sslmode');

    const client = new pg.Client({
      connectionString: clean.toString(),
      ssl: ssl(),
      connectionTimeoutMillis: 15_000,
    });
    try {
      await client.connect();
      const v = await client.query('SELECT version()');
      const t = await client.query(
        `SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'`
      );
      line('เข้าสู่ระบบ', '✓ สำเร็จ');
      line('เวอร์ชัน', v.rows[0].version.split(' ').slice(0, 2).join(' '));
      line('จำนวนตาราง', `${t.rows[0].n} ตาราง`);
      if (t.rows[0].n === 0) {
        console.log('\n  → ยังไม่มีตาราง รันคำสั่งนี้ก่อน:  npx prisma db push');
      }
      await client.end();
    } catch (err) {
      line('เข้าสู่ระบบ', `✗ ${err.message}`);
    }
  }
}

// ---------- MySQL ต้นทาง ----------
const legacySources = [
  ['office_2 (ระบบหลังบ้านเดิม)', process.env.LEGACY_MYSQL_URL],
  ['carcar (thenext vip)', process.env.VAN_DATABASE_URL],
  ['catering (หม้อโปรด)', process.env.CATERING_DATABASE_URL],
];

for (const [label, url] of legacySources) {
  console.log(`\nMySQL ต้นทาง — ${label}`);
  if (!url) {
    line('สถานะ', '· ยังไม่ได้ตั้งค่า (ข้ามการย้ายข้อมูลชุดนี้)');
    continue;
  }

  const u = new URL(url);
  line('host', `${u.hostname}:${u.port || 3306}`);

  const probe = await tcpProbe(u.hostname, Number(u.port) || 3306);
  line('TCP', probe.ok ? '✓ ถึงปลายทาง' : `✗ ${probe.reason}`);
  if (!probe.ok) continue;

  try {
    const conn = await mysql.createConnection({
      host: u.hostname,
      port: Number(u.port) || 3306,
      user: decodeURIComponent(u.username),
      password: decodeURIComponent(u.password),
      database: u.pathname.replace(/^\//, ''),
      connectTimeout: 12_000,
    });
    const [rows] = await conn.query('SHOW TABLES');
    line('เข้าสู่ระบบ', '✓ สำเร็จ');
    line('จำนวนตาราง', `${rows.length} ตาราง`);
    await conn.end();
  } catch (err) {
    line('เข้าสู่ระบบ', `✗ ${err.code ?? ''} ${err.message}`);
  }
}

console.log('\n=== ลำดับคำสั่งย้ายข้อมูล ===');
console.log('  1. npx prisma db push          สร้างตารางบน PostgreSQL');
console.log('  2. npm run migrate:core        ย้ายระบบหลังบ้านจาก MySQL office_2');
console.log('  3. npm run import:van          นำเข้าข้อมูลรถตู้ (thenext vip)');
console.log('  4. npm run import:catering     นำเข้าข้อมูลหม้อโปรด (ต้องมี CATERING_DATABASE_URL)');
console.log('  หรือถ้าเริ่มใหม่ทั้งหมด:  npm run db:seed\n');
