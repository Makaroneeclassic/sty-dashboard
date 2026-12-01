/**
 * เครื่องมือย้ายข้อมูลจาก MySQL เข้า PostgreSQL
 *
 * ใช้ร่วมกันทั้งสามสคริปต์ย้ายข้อมูล (core / van / catering)
 *
 * หัวใจของไฟล์นี้คือการ **แปลงชนิดข้อมูลตามที่ปลายทางเป็นจริง** ไม่ใช่เดาจากค่า:
 * สคริปต์อ่านชนิดคอลัมน์จาก information_schema ของ PostgreSQL ก่อน แล้วค่อยแปลง
 * ค่าจาก MySQL ให้ตรง จุดที่มักพลาดคือ
 *   - MySQL เก็บ boolean เป็น TINYINT(1) ซึ่ง mysql2 คืนมาเป็นเลข 0/1
 *   - MySQL คืน JSON เป็นสตริง แต่ PostgreSQL ต้องการ jsonb
 *   - CHAR(36) ที่เป็น UUID ต้องส่งเป็นสตริงให้ PostgreSQL cast เอง
 *   - ค่าว่าง '' ในคอลัมน์ uuid/ตัวเลข ต้องกลายเป็น NULL ไม่ใช่ error
 */

import mysql from 'mysql2/promise';
import pg from 'pg';

export function mysqlPool(url) {
  const u = new URL(url);
  return mysql.createPool({
    host: u.hostname,
    port: Number(u.port) || 3306,
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: u.pathname.replace(/^\//, ''),
    connectionLimit: 4,
    timezone: 'Z',
    supportBigNumbers: true,
    bigNumberStrings: true,
    dateStrings: false,
  });
}

/**
 * connection string ที่ตัด `sslmode` ออกแล้ว
 *
 * pg เวอร์ชันใหม่ตีความ sslmode=require เป็น verify-full และค่านั้นทับตัวเลือก
 * ssl ที่ส่งเข้ามาเป็น object ทำให้ต่อ DigitalOcean ไม่ได้ (CA ของเขาไม่ได้อยู่ใน
 * trust store ของ Node) เราจึงคุมเรื่อง TLS ผ่านพารามิเตอร์ ssl ที่เดียว
 */
export function pgConnectionString(raw) {
  const url = new URL(raw);
  url.searchParams.delete('sslmode');
  return url.toString();
}

export async function pgClient(url, ssl) {
  const client = new pg.Client({
    connectionString: pgConnectionString(url),
    ssl,
    connectionTimeoutMillis: 20_000,
  });
  await client.connect();
  return client;
}

/** ชนิดข้อมูลของทุกคอลัมน์ในตารางปลายทาง */
export async function columnTypes(client, table) {
  const { rows } = await client.query(
    `SELECT column_name, data_type, udt_name
       FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1`,
    [table]
  );
  const map = new Map();
  for (const r of rows) map.set(r.column_name, r.udt_name || r.data_type);
  return map;
}

/** แปลงค่าหนึ่งช่องให้ตรงกับชนิดของคอลัมน์ปลายทาง */
export function coerce(value, pgType) {
  if (value === null || value === undefined) return null;

  switch (pgType) {
    case 'bool':
      // mysql2 คืน TINYINT(1) เป็นเลข — ต้องแปลงเอง ไม่งั้น PostgreSQL ปฏิเสธ
      if (typeof value === 'boolean') return value;
      if (typeof value === 'number') return value !== 0;
      if (typeof value === 'string') return value === '1' || value.toLowerCase() === 'true';
      if (Buffer.isBuffer(value)) return value[0] === 1;
      return Boolean(value);

    case 'uuid':
      return String(value).trim() === '' ? null : String(value).trim();

    case 'jsonb':
    case 'json':
      if (typeof value === 'string') {
        const trimmed = value.trim();
        if (trimmed === '') return null;
        try {
          return JSON.stringify(JSON.parse(trimmed));
        } catch {
          // ค่าที่ไม่ใช่ JSON — เก็บเป็นสตริง JSON เพื่อไม่ให้ข้อมูลหาย
          return JSON.stringify(trimmed);
        }
      }
      return JSON.stringify(value);

    case 'int2':
    case 'int4':
    case 'int8':
    case 'numeric':
    case 'float4':
    case 'float8': {
      if (value === '') return null;
      const n = typeof value === 'bigint' ? value.toString() : value;
      return n;
    }

    case 'timestamptz':
    case 'timestamp':
    case 'date':
      return value instanceof Date ? value : new Date(value);

    default:
      if (typeof value === 'bigint') return value.toString();
      if (Buffer.isBuffer(value)) return value.toString('utf8');
      return value;
  }
}

/**
 * คัดลอกทั้งตาราง
 *
 * @param {object} opts
 * @param {import('mysql2/promise').Pool} opts.source
 * @param {import('pg').Client} opts.target
 * @param {string} opts.from            ชื่อตารางต้นทาง (MySQL)
 * @param {string} opts.to              ชื่อตารางปลายทาง (PostgreSQL)
 * @param {Record<string,string>} [opts.rename]  แม็พชื่อคอลัมน์ ต้นทาง -> ปลายทาง
 * @param {(row:object)=>object|null} [opts.transform] ปรับแถวก่อนเขียน คืน null = ข้ามแถวนี้
 * @param {string[]} [opts.skipColumns] คอลัมน์ต้นทางที่ไม่ต้องคัดลอก
 * @param {string} [opts.where]         เงื่อนไขเพิ่มเติมฝั่งต้นทาง
 * @param {number} [opts.batchSize]
 */
export async function copyTable({
  source,
  target,
  from,
  to,
  rename = {},
  transform,
  skipColumns = [],
  where,
  batchSize = 200,
}) {
  const types = await columnTypes(target, to);
  if (types.size === 0) {
    return { table: to, copied: 0, skipped: 0, error: `ไม่พบตาราง ${to} ในปลายทาง` };
  }

  let rows;
  try {
    const [result] = await source.query(`SELECT * FROM \`${from}\`${where ? ` WHERE ${where}` : ''}`);
    rows = result;
  } catch (err) {
    return { table: to, copied: 0, skipped: 0, error: `อ่านตาราง ${from} ไม่ได้: ${err.message}` };
  }

  if (rows.length === 0) return { table: to, copied: 0, skipped: 0 };

  let copied = 0;
  let skipped = 0;

  for (let i = 0; i < rows.length; i += batchSize) {
    const batch = rows.slice(i, i + batchSize);

    for (const raw of batch) {
      const row = transform ? transform(raw) : raw;
      if (!row) {
        skipped += 1;
        continue;
      }

      const columns = [];
      const values = [];

      for (const [key, value] of Object.entries(row)) {
        if (skipColumns.includes(key)) continue;
        const targetCol = rename[key] ?? key;
        const pgType = types.get(targetCol);
        if (!pgType) continue; // คอลัมน์ที่ปลายทางไม่มี — ข้ามไปเงียบ ๆ
        columns.push(`"${targetCol}"`);
        values.push(coerce(value, pgType));
      }

      if (columns.length === 0) {
        skipped += 1;
        continue;
      }

      const placeholders = values.map((_, idx) => `$${idx + 1}`).join(', ');
      try {
        await target.query(
          `INSERT INTO "${to}" (${columns.join(', ')}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`,
          values
        );
        copied += 1;
      } catch (err) {
        skipped += 1;
        if (skipped <= 3) {
          console.warn(`  ⚠ ${to}: ${err.message.split('\n')[0]}`);
        }
      }
    }
  }

  return { table: to, copied, skipped, total: rows.length };
}

/**
 * ขยับ sequence ของคอลัมน์ id ให้ต่อจากค่าสูงสุดที่นำเข้ามา
 * ถ้าไม่ทำ แถวถัดไปที่ระบบสร้างเองจะได้ id ซ้ำกับข้อมูลที่ย้ายมา
 */
export async function resetSequence(client, table, column = 'id') {
  try {
    await client.query(
      `SELECT setval(
         pg_get_serial_sequence($1, $2),
         COALESCE((SELECT MAX("${column}") FROM "${table}"), 0) + 1,
         false
       )`,
      [table, column]
    );
    return true;
  } catch {
    // ตารางที่ใช้ uuid ไม่มี sequence — ไม่ใช่ข้อผิดพลาด
    return false;
  }
}

export function printSummary(results) {
  const rows = results.map((r) => ({
    ตาราง: r.table,
    ทั้งหมด: r.total ?? 0,
    'ย้ายสำเร็จ': r.copied,
    ข้าม: r.skipped,
    ปัญหา: r.error ?? '',
  }));
  console.table(rows);

  const totalCopied = results.reduce((s, r) => s + r.copied, 0);
  const totalSkipped = results.reduce((s, r) => s + r.skipped, 0);
  const failed = results.filter((r) => r.error);
  console.log(`\nรวมย้ายสำเร็จ ${totalCopied} แถว · ข้าม ${totalSkipped} แถว`);
  if (failed.length) {
    console.log(`⚠ ตารางที่มีปัญหา: ${failed.map((f) => f.table).join(', ')}`);
  }
}
