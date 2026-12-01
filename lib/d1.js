/**
 * Cloudflare D1 client — เรียกผ่าน REST query API
 *
 * แอปนี้รันบน Node ไม่ใช่ Workers จึงไม่มี D1 binding ให้ import
 * ทุกคำสั่งยิงไปที่
 *   POST /accounts/{account}/d1/database/{database}/query
 * พร้อม API token ที่มีสิทธิ์ "D1 → Edit"
 *
 * ค่าเชื่อมต่อมาจาก **หน้าตั้งค่าในระบบ** เป็นหลัก (ตาราง system_settings)
 * แล้วค่อย fallback ไปที่ .env — ผู้ดูแลจึงเปลี่ยนได้เองโดยไม่ต้องเข้าเซิร์ฟเวอร์
 *
 * ทุกคำสั่งมีค่า round trip หนึ่งครั้ง — รวมคำสั่งที่เกี่ยวข้องกันด้วย batch()
 * แทนการยิงทีละคำสั่ง
 */

import { getSettings } from './settings';

const API_BASE = 'https://api.cloudflare.com/client/v4';

const KEYS = ['cloudflare.accountId', 'cloudflare.apiToken', 'cloudflare.d1DatabaseId'];

/** อ่านค่าเชื่อมต่อจากหน้าตั้งค่า แล้ว fallback ไป .env */
export async function d1Config() {
  const s = await getSettings(KEYS);
  return {
    accountId: s['cloudflare.accountId'],
    apiToken: s['cloudflare.apiToken'],
    databaseId: s['cloudflare.d1DatabaseId'],
  };
}

/** ตั้งค่าครบหรือยัง */
export async function d1Configured() {
  const c = await d1Config();
  return Boolean(c.accountId && c.apiToken && c.databaseId);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * เรียก D1 ผ่าน REST API พร้อมลองใหม่เมื่อเครือข่ายสะดุด
 *
 * D1 อยู่คนละทวีปกับผู้ใช้ บางครั้งคำขอเดียวใช้เวลาเกิน 20 วินาทีแล้วถูกตัด
 * ถ้าไม่ลองใหม่ ผู้ใช้จะเจอ error ทั้งที่ครั้งถัดไปก็ผ่าน
 *
 * ลองใหม่เฉพาะกรณีที่ยังไม่ได้คำตอบจากปลายทาง (timeout / เครือข่ายล่ม) เท่านั้น
 * ถ้า D1 ตอบกลับมาว่าคำสั่งผิด การลองใหม่ก็ได้ผลเดิม จึงโยน error ออกไปเลย
 *
 * คำสั่งเขียนทุกคำสั่งใน lib/ai/store.js เขียนให้รันซ้ำแล้วผลเท่าเดิม
 * (INSERT OR IGNORE บน id ที่แอปสร้างเอง และ UPDATE ที่คำนวณค่าใหม่ทั้งหมด)
 * การลองใหม่จึงไม่ทำให้ข้อมูลซ้ำแม้คำสั่งแรกจะลงไปแล้วก่อนโดนตัด
 */
async function call(path, body, { retries = 2 } = {}) {
  const { accountId, apiToken, databaseId } = await d1Config();
  if (!accountId || !apiToken || !databaseId) {
    throw new Error('ยังไม่ได้ตั้งค่า Cloudflare D1 — ตั้งได้ที่หน้า ตั้งค่าระบบ → ประวัติแชท AI');
  }

  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    if (attempt > 0) await sleep(attempt * 600);

    let res;
    try {
      res = await fetch(`${API_BASE}/accounts/${accountId}/d1/database/${databaseId}/${path}`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${apiToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (err) {
      // timeout หรือต่อไม่ติด — ยังไม่รู้ผล ลองใหม่ได้
      lastError = new Error(
        err.name === 'TimeoutError' ? 'D1 ไม่ตอบภายใน 20 วินาที' : `ต่อ D1 ไม่ได้ — ${err.message}`
      );
      continue;
    }

    const payload = await res.json().catch(() => ({}));
    if (res.ok && payload.success !== false) return payload.result ?? [];

    const message =
      payload.errors?.map((e) => `${e.code}: ${e.message}`).join('; ') || `HTTP ${res.status}`;
    lastError = new Error(`D1 request failed — ${message}`);

    // 5xx คือฝั่ง Cloudflare สะดุดเอง ลองใหม่ได้ ส่วน 4xx คือคำขอผิด ลองใหม่ก็ได้ผลเดิม
    if (res.status < 500) throw lastError;
  }

  throw lastError;
}

/**
 * รันหนึ่งคำสั่ง
 * @param {string} sql
 * @param {Array} params ผูกกับ `?`
 * @returns {Promise<Array<object>>} แถวผลลัพธ์ (ว่างสำหรับคำสั่งเขียน)
 */
export async function d1Query(sql, params = []) {
  const result = await call('query', { sql, params });
  return result[0]?.results ?? [];
}

/** metadata ของคำสั่งเขียน (จำนวนแถว / last_row_id) */
export async function d1Execute(sql, params = []) {
  const result = await call('query', { sql, params });
  return result[0]?.meta ?? {};
}

/** หลายคำสั่งใน round trip เดียว — D1 รันเรียงกันแบบ atomic */
export async function d1Batch(statements) {
  const sql = statements.map((s) => s.sql).join(';\n');
  const params = statements.flatMap((s) => s.params ?? []);
  return call('query', { sql, params });
}

/** ตรวจสุขภาพสำหรับหน้าตั้งค่า */
export async function pingD1() {
  const started = Date.now();
  const cfg = await d1Config();

  const missing = [
    !cfg.accountId && 'Account ID',
    !cfg.apiToken && 'API Token',
    !cfg.databaseId && 'Database ID',
  ].filter(Boolean);

  if (missing.length) {
    return { ok: false, error: `ยังไม่ได้กรอก: ${missing.join(', ')}` };
  }

  try {
    await d1Query('SELECT 1 AS ok');
    return { ok: true, latencyMs: Date.now() - started };
  } catch (err) {
    return { ok: false, latencyMs: Date.now() - started, error: err?.message };
  }
}
