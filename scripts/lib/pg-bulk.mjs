/**
 * เขียนลง PostgreSQL เป็นก้อน — INSERT … ON CONFLICT DO UPDATE ทีละ chunk
 *
 * ใช้กับสคริปต์ย้ายข้อมูลจาก ProMaxx: ฐานจริงอยู่ต่างภูมิภาค การ upsert ทีละแถวหลายพันแถว
 * จะใช้เวลาหลายนาที ส่วนแบบก้อนละ 500 แถวใช้ไม่กี่วินาที
 */

import pg from 'pg';
import { sslOptions, pgConnectionString } from '../../lib/db.js';

export const CHUNK = 500;

export async function connect() {
  const client = new pg.Client({ connectionString: pgConnectionString(), ssl: sslOptions(), connectionTimeoutMillis: 20_000 });
  await client.connect();
  return client;
}

const q = (c) => `"${c}"`;

/**
 * @param {pg.Client} client
 * @param {string} table
 * @param {string[]} columns
 * @param {object[]} rows
 * @param {{ conflict: string[], update: string[], returning?: string[] }} opts
 */
export async function bulkUpsert(client, table, columns, rows, { conflict, update, returning = ['id'] }) {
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
    const sql =
      `INSERT INTO ${table} (${columns.map(q).join(', ')}) VALUES ${values.join(', ')}\n` +
      `ON CONFLICT (${conflict.map(q).join(', ')}) DO UPDATE SET ${update.map((c) => `${q(c)} = EXCLUDED.${q(c)}`).join(', ')}\n` +
      `RETURNING ${returning.map(q).join(', ')}`;
    const res = await client.query(sql, params);
    out.push(...res.rows);
  }
  return out;
}

/** INSERT ล้วนเป็นก้อน (ไม่มี conflict) */
export async function bulkInsert(client, table, columns, rows) {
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
    await client.query(`INSERT INTO ${table} (${columns.map(q).join(', ')}) VALUES ${values.join(', ')}`, params);
  }
}
