/**
 * ค่าตั้งค่าระดับระบบที่แก้ได้จากหน้าตั้งค่า
 *
 * ปัญหาที่แก้: ค่าอย่าง Cloudflare D1 หรือ LINE token เดิมอยู่ใน `.env` เท่านั้น
 * ซึ่งแปลว่าต้องเข้าเซิร์ฟเวอร์ แก้ไฟล์ แล้วรีสตาร์ท ทุกครั้งที่เปลี่ยน
 * ตารางนี้ทำให้ผู้ดูแลแก้จากหน้าเว็บได้ โดยที่ `.env` ยังใช้ได้อยู่
 *
 * ลำดับการอ่าน: ตาราง system_settings ก่อน → ถ้าไม่มีค่อยใช้ `.env`
 * การ deploy อัตโนมัติที่ตั้งค่าผ่าน environment variable จึงยังทำงานเหมือนเดิม
 *
 * ค่าที่เป็นความลับถูกเข้ารหัส AES-256-GCM ก่อนบันทึก และ `readPublic()`
 * จะคืนเป็นค่าที่ปิดบังไว้เสมอ — ค่าเต็มไม่เคยออกจากเซิร์ฟเวอร์
 */

import { prisma } from './db';
import { encrypt, decrypt, maskTail } from './crypto';

/**
 * ค่าที่หน้าตั้งค่าจัดการได้ — ประกาศไว้ที่เดียวเพื่อกันไม่ให้ใครเขียนคีย์มั่ว
 * ผ่าน API และเพื่อให้หน้าจอสร้างฟอร์มจากรายการนี้ได้เลย
 */
export const SETTING_DEFINITIONS = [
  {
    /**
     * เปิดปุ่มลบรายการให้เจ้าของระบบ
     *
     * ปิดไว้เป็นค่าตั้งต้น — การลบข้ามทุกฟีเจอร์เป็นอำนาจที่กว้างมาก ควรเปิดตอนที่
     * ตั้งใจจะใช้จริง แล้วปิดกลับเมื่อเก็บกวาดเสร็จ จะได้ไม่มีปุ่มลบค้างอยู่ทุกแถว
     * ให้กดพลาดในการใช้งานประจำวัน
     *
     * เป็นสวิตช์ระดับระบบ ไม่ใช่สิทธิ์รายคน — ปิดแล้วแม้แต่เจ้าของระบบก็ลบไม่ได้
     * ทั้งที่หน้าจอและที่ API
     */
    key: 'records.deleteEnabled',
    label: 'เปิดปุ่มลบรายการ (เฉพาะเจ้าของระบบ)',
    category: 'records',
    type: 'boolean',
    secret: false,
    hint: 'เปิดแล้วจะมีกากบาทเล็ก ๆ ท้ายแถวของทุกรายการ กดแล้วถามยืนยันก่อนลบเสมอ — ลบแล้วกู้คืนได้',
  },
  {
    key: 'cloudflare.accountId',
    envKey: 'CLOUDFLARE_ACCOUNT_ID',
    label: 'Cloudflare Account ID',
    category: 'ai_history',
    secret: false,
    hint: 'หาได้จากหน้า Overview ของบัญชี Cloudflare หรือคำสั่ง wrangler whoami',
    placeholder: '32 ตัวอักษร',
  },
  {
    key: 'cloudflare.apiToken',
    envKey: 'CLOUDFLARE_API_TOKEN',
    label: 'Cloudflare API Token',
    category: 'ai_history',
    secret: true,
    hint: 'ต้องมีสิทธิ์ Account → D1 → Edit เท่านั้น อย่าใช้ Global API Key',
    placeholder: 'สร้างที่ dash.cloudflare.com/profile/api-tokens',
  },
  {
    key: 'cloudflare.d1DatabaseId',
    envKey: 'D1_DATABASE_ID',
    label: 'D1 Database ID',
    category: 'ai_history',
    secret: false,
    hint: 'ได้จากคำสั่ง wrangler d1 create <ชื่อ> หรือหน้า D1 ใน dashboard',
    placeholder: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
  },
  {
    key: 'line.channelAccessToken',
    envKey: 'LINE_CHANNEL_ACCESS_TOKEN',
    label: 'LINE Channel Access Token',
    category: 'line',
    secret: true,
    hint: 'จาก LINE Developers Console → Messaging API → Channel access token',
  },
  {
    key: 'telegram.botToken',
    envKey: 'TELEGRAM_BOT_TOKEN',
    label: 'Telegram Bot Token (บอทกลางของบริษัท)',
    category: 'telegram',
    secret: true,
    hint: 'สร้างบอทกับ @BotFather ใน Telegram แล้วคัดลอก token มาทั้งบรรทัด — ห้องที่ไม่ได้ตั้งบอทของตัวเองจะใช้บอทนี้',
    placeholder: '1234567890:AAxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
  },
  {
    key: 'line.channelSecret',
    envKey: 'LINE_CHANNEL_SECRET',
    label: 'LINE Channel Secret',
    category: 'line',
    secret: true,
  },
  {
    key: 'ai.xaiApiKey',
    envKey: 'XAI_API_KEY',
    label: 'xAI API Key (Grok)',
    category: 'ai',
    secret: true,
    hint: 'สร้างที่ console.x.ai',
  },
  {
    key: 'ai.geminiApiKey',
    envKey: 'GEMINI_API_KEY',
    label: 'Google Gemini API Key',
    category: 'ai',
    secret: true,
    hint: 'สร้างที่ aistudio.google.com/app/apikey',
  },
  {
    /**
     * ไอคอนบนแท็บเบราว์เซอร์ของทั้งระบบ
     *
     * เก็บเป็น storage key ไม่ใช่ URL — URL ของ R2 หมดอายุ ส่วน key คงที่
     * แล้วให้ /api/branding/favicon เป็นตัวเสิร์ฟไบต์ออกไป (ดูเหตุผลที่ปลายทางนั้น)
     */
    key: 'branding.faviconKey',
    label: 'ไอคอนแท็บเบราว์เซอร์ (favicon)',
    category: 'branding',
    type: 'photo',
    photoPurpose: 'favicon',
    secret: false,
    hint: 'PNG · ICO · SVG ขนาดไม่เกิน 512 KB — แนะนำรูปจัตุรัส 512×512 px จะได้คมทั้งบนแท็บและตอนเพิ่มลงหน้าจอมือถือ',
  },
  {
    key: 'integration.cateringDatabaseUrl',
    envKey: 'CATERING_DATABASE_URL',
    label: 'Connection string ฐานข้อมูลหม้อโปรดเดิม',
    category: 'integration',
    secret: true,
    hint: 'ใช้เฉพาะตอนย้ายข้อมูลเข้ามาที่ cloud db — หลังย้ายเสร็จลบทิ้งได้',
    placeholder: 'mysql://user:pass@host:3306/catering',
  },
];

const BY_KEY = new Map(SETTING_DEFINITIONS.map((d) => [d.key, d]));

/**
 * แคชในหน่วยความจำ — ค่าตั้งค่าถูกอ่านแทบทุก request แต่เปลี่ยนนาน ๆ ครั้ง
 * TTL สั้น ๆ ทำให้ไม่ต้องยิงฐานข้อมูลซ้ำ และแก้แล้วเห็นผลภายในไม่กี่วินาที
 */
const CACHE = { data: null, expiresAt: 0 };
const CACHE_TTL_MS = 15_000;

async function loadAll() {
  if (CACHE.data && Date.now() < CACHE.expiresAt) return CACHE.data;

  let rows = [];
  try {
    rows = await prisma.systemSetting.findMany();
  } catch (err) {
    // ตารางอาจยังไม่ถูกสร้างตอนติดตั้งครั้งแรก — ให้ fallback ไป .env เงียบ ๆ
    console.warn('[settings] อ่าน system_settings ไม่ได้:', err?.message);
  }

  const map = new Map();
  for (const row of rows) {
    map.set(row.key, row.isSecret ? decrypt(row.value) : row.value);
  }

  CACHE.data = map;
  CACHE.expiresAt = Date.now() + CACHE_TTL_MS;
  return map;
}

/** ล้างแคชทันทีหลังบันทึก เพื่อให้ผลมีทันทีไม่ต้องรอ TTL */
export function invalidateSettingsCache() {
  CACHE.data = null;
  CACHE.expiresAt = 0;
}

/**
 * อ่านค่าหนึ่งตัว: ตารางก่อน แล้วค่อย .env
 * @returns {Promise<string|null>}
 */
export async function getSetting(key) {
  const def = BY_KEY.get(key);
  const map = await loadAll();
  const stored = map.get(key);
  if (stored) return stored;
  return (def?.envKey && process.env[def.envKey]) || null;
}

/** อ่านหลายค่าพร้อมกัน คืนเป็น object ตามคีย์ที่ขอ */
export async function getSettings(keys) {
  const map = await loadAll();
  const out = {};
  for (const key of keys) {
    const def = BY_KEY.get(key);
    out[key] = map.get(key) || (def?.envKey && process.env[def.envKey]) || null;
  }
  return out;
}

/**
 * รายการค่าตั้งค่าสำหรับแสดงบนหน้าจอ — ค่าที่เป็นความลับถูกปิดบัง
 * และบอกด้วยว่าค่าปัจจุบันมาจากตารางหรือจาก .env
 */
export async function readPublic(category) {
  const map = await loadAll();
  return SETTING_DEFINITIONS.filter((d) => !category || d.category === category).map((d) => {
    const stored = map.get(d.key);
    const fromEnv = d.envKey ? process.env[d.envKey] : null;
    const effective = stored || fromEnv || null;

    return {
      key: d.key,
      label: d.label,
      category: d.category,
      secret: d.secret,
      hint: d.hint ?? null,
      placeholder: d.placeholder ?? null,
      envKey: d.envKey ?? null,
      // ช่องที่เป็นรูป — หน้าจอใช้ตัดสินว่าจะวาดตัวอัปโหลดแทนช่องข้อความ
      type: d.type ?? 'text',
      photoPurpose: d.photoPurpose ?? null,
      value: d.type === 'photo' ? (effective ?? '') : undefined,
      source: stored ? 'database' : fromEnv ? 'env' : 'none',
      configured: Boolean(effective),
      // ค่าลับแสดงแค่ท้าย ค่าไม่ลับแสดงเต็มได้ (account id / database id ไม่ใช่ความลับ)
      display: effective ? (d.secret ? maskTail(effective, 4) : effective) : null,
    };
  });
}

/**
 * บันทึกค่า — ส่งค่าว่างเพื่อลบค่าในตาราง (แล้วกลับไปใช้ .env ถ้ามี)
 * ค่าที่ขึ้นต้นด้วย • คือค่าที่ปิดบังไว้ แปลว่าผู้ใช้ไม่ได้แก้ช่องนั้น จึงข้ามไป
 */
export async function writeSettings(entries, userId) {
  const results = [];

  for (const [key, rawValue] of Object.entries(entries)) {
    const def = BY_KEY.get(key);
    if (!def) continue;

    const value = typeof rawValue === 'string' ? rawValue.trim() : rawValue;
    if (typeof value === 'string' && value.startsWith('•')) continue;

    if (!value) {
      await prisma.systemSetting.deleteMany({ where: { key } });
      results.push({ key, action: 'cleared' });
      continue;
    }

    await prisma.systemSetting.upsert({
      where: { key },
      update: {
        value: def.secret ? encrypt(value) : value,
        isSecret: def.secret,
        category: def.category,
        updatedById: userId ?? null,
      },
      create: {
        key,
        value: def.secret ? encrypt(value) : value,
        isSecret: def.secret,
        category: def.category,
        updatedById: userId ?? null,
      },
    });
    results.push({ key, action: 'saved' });
  }

  invalidateSettingsCache();
  return results;
}

/**
 * เปิดปุ่มลบรายการอยู่หรือไม่
 *
 * ตรวจที่เดียวแล้วใช้ทั้งฝั่งหน้าจอ (ซ่อนปุ่ม) และฝั่ง API (ปฏิเสธคำสั่งลบ) —
 * การซ่อนปุ่มอย่างเดียวไม่ใช่การปิดฟีเจอร์ เพราะยิง API ตรงได้อยู่ดี
 */
export async function recordDeleteEnabled() {
  return (await getSetting('records.deleteEnabled')) === '1';
}
