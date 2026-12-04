/**
 * 9router — gateway AI แบบ OpenAI-compatible ที่ตั้งเองได้
 *
 * ไฟล์นี้ดูแลทุกอย่างที่ไม่ใช่การสตรีม: อ่านค่าตั้งค่า, รายชื่อโมเดลที่เลือกไว้,
 * โมเดลของงานเบื้องหลัง, และเพดานรายวัน ส่วนการเรียก /v1/chat/completions
 * แบบสตรีมอยู่ใน providers.js คู่กับ xAI เพราะเป็นโปรโตคอลเดียวกัน
 *
 * ค่าตั้งค่า (SystemSetting ผ่าน lib/settings.js):
 *   ai.router.enabled   '1' = เปิด — ไม่มีค่าใน .env ให้ตั้งแทน ต้องเปิดจากหน้าเว็บเสมอ
 *   ai.router.baseUrl   http://host:20128 หรือ .../v1 ก็ได้ (.env: AI_ROUTER_BASE_URL)
 *   ai.router.apiKey    Bearer token เก็บแบบเข้ารหัส (.env: AI_ROUTER_API_KEY)
 *   ai.router.fallback  ว่าง = เปิด · '0' = ปิด
 *   ai.router.tasks     JSON { quotation|materials|analysis|ocr: modelId }
 *   ai.router.limits    JSON { role: จำนวนครั้งต่อวัน } — 0/ว่าง = ไม่จำกัด
 *
 * โมเดลที่เลือกเก็บในตาราง ai_router_models และมี id ในระบบเป็น `router:<modelId>`
 * ยอดใช้รายวันนับในตาราง ai_usage_daily
 *
 * import แบบ relative เท่านั้น — providers.js โหลดไฟล์นี้แบบ dynamic import
 * และสคริปต์ใน scripts/ ก็ import providers.js ตรง ๆ โดยไม่ผ่าน alias ของ Next
 */

import { prisma } from '../db.js';
import { getSettings } from '../settings.js';

export const ROUTER_PREFIX = 'router:';

/** งานเบื้องหลังที่เลือกโมเดลของ 9router แยกได้ */
export const ROUTER_TASKS = {
  quotation: 'ร่างใบเสนอราคา',
  materials: 'จับคู่วัตถุดิบ',
  analysis: 'วิเคราะห์ข้อมูล',
  ocr: 'อ่านรูปบิล / เลขไมล์ (OCR)',
};

export const isRouterId = (id) => typeof id === 'string' && id.startsWith(ROUTER_PREFIX);
export const routerIdOf = (modelId) => `${ROUTER_PREFIX}${modelId}`;
export const routerNameOf = (id) => (isRouterId(id) ? id.slice(ROUTER_PREFIX.length) : id);

/**
 * ที่อยู่ฐานรวม /v1 — รับได้ทั้งแบบมีและไม่มี /v1 ท้าย
 * `http://host:20128`, `http://host:20128/`, `http://host:20128/v1/` → `http://host:20128/v1`
 */
export function normaliseBaseUrl(raw) {
  const s = String(raw ?? '').trim().replace(/\/+$/, '');
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) return null;
  return /\/v1$/i.test(s) ? s : `${s}/v1`;
}

function parseJsonObject(raw) {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

/** ค่าตั้งค่าทั้งชุด อ่านครั้งเดียว (lib/settings มีแคช 15 วินาทีอยู่แล้ว) */
export async function routerConfig() {
  const s = await getSettings([
    'ai.router.enabled',
    'ai.router.baseUrl',
    'ai.router.apiKey',
    'ai.router.fallback',
    'ai.router.tasks',
    'ai.router.limits',
  ]);
  return {
    enabled: s['ai.router.enabled'] === '1',
    baseUrl: normaliseBaseUrl(s['ai.router.baseUrl']),
    apiKey: s['ai.router.apiKey'] || null,
    fallback: s['ai.router.fallback'] !== '0',
    tasks: parseJsonObject(s['ai.router.tasks']),
    limits: parseJsonObject(s['ai.router.limits']),
  };
}

/** headers ของทุกคำขอไป 9router */
export function routerHeaders(apiKey) {
  return {
    'content-type': 'application/json',
    ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
  };
}

/**
 * รายชื่อโมเดลบนเครื่อง 9router — GET {baseUrl}/v1/models
 * ใช้กับปุ่ม "ทดสอบการเชื่อมต่อ" ในหน้าตั้งค่า
 *
 * @returns {Promise<{ok:true, latencyMs:number, models:string[]}|{ok:false, error:string}>}
 */
export async function fetchRemoteModels({ baseUrl, apiKey }) {
  const base = normaliseBaseUrl(baseUrl);
  if (!base) return { ok: false, error: 'ที่อยู่ 9router ต้องขึ้นต้นด้วย http:// หรือ https://' };

  const started = Date.now();
  let res;
  try {
    res = await fetch(`${base}/models`, {
      headers: routerHeaders(apiKey),
      signal: AbortSignal.timeout(10_000),
      cache: 'no-store',
    });
  } catch (err) {
    return {
      ok: false,
      error: err?.name === 'TimeoutError' ? 'ต่อไม่ติดภายใน 10 วินาที' : `ต่อไม่ติด: ${err?.cause?.code ?? err?.message}`,
    };
  }

  if (res.status === 401 || res.status === 403) {
    return { ok: false, error: `Token ใช้ไม่ได้ (HTTP ${res.status})` };
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    return { ok: false, error: `HTTP ${res.status} ${detail.slice(0, 160)}` };
  }

  const payload = await res.json().catch(() => null);
  const list = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload) ? payload : [];
  const models = [...new Set(list.map((m) => (typeof m === 'string' ? m : m?.id)).filter(Boolean))].sort();
  return { ok: true, latencyMs: Date.now() - started, models };
}

// ---------- โมเดลที่เลือกไว้ --------------------------------------------------

/** แปลงแถวในตารางเป็นรูปเดียวกับ AI_MODELS ใน providers.js */
export function toModelEntry(row) {
  return {
    id: routerIdOf(row.modelId),
    provider: 'router',
    routerModel: row.modelId,
    label: row.label || row.modelId,
    description: `ผ่าน 9router · ${row.modelId}`,
    default: row.isDefault,
    roles: row.roles ?? [],
    capabilities: { vision: Boolean(row.vision), files: false, image: false },
  };
}

/** แถวทั้งหมดในตาราง — ตารางยังไม่ถูกสร้าง (ยังไม่ได้ db push) ถือว่าไม่มีโมเดล */
export async function savedRouterModels() {
  try {
    return await prisma.aiRouterModel.findMany({ orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }] });
  } catch (err) {
    console.warn('[ai/router] อ่าน ai_router_models ไม่ได้:', err?.message);
    return [];
  }
}

/** role นี้ใช้โมเดลนี้ได้ไหม — roles ว่าง = ทุก role */
export function roleAllowed(entry, role) {
  return !entry.roles?.length || (role && entry.roles.includes(role));
}

/**
 * โมเดลของ 9router ที่โชว์ในหน้าแชตได้ตอนนี้
 * ปิด 9router อยู่ = ไม่มีเลย แม้จะเลือกโมเดลไว้แล้ว
 */
export async function routerChatModels(role) {
  const cfg = await routerConfig();
  if (!cfg.enabled || !cfg.baseUrl) return [];
  const rows = await savedRouterModels();
  return rows.map(toModelEntry).filter((m) => (role === undefined ? true : roleAllowed(m, role)));
}

/** หาโมเดลหนึ่งตัวจาก id `router:<modelId>` (ไม่สนว่าเปิดอยู่ไหม — ตัวเรียกตัดสินเอง) */
export async function findRouterModel(id) {
  const name = routerNameOf(id);
  if (!name) return null;
  try {
    const row = await prisma.aiRouterModel.findUnique({ where: { modelId: name } });
    if (row) return toModelEntry(row);
  } catch {
    // ตารางยังไม่มี — ตกไปใช้รูปขั้นต่ำด้านล่าง
  }
  // โมเดลที่ถูกเอาออกจากรายการแล้วแต่บทสนทนาเก่ายังอ้างอยู่ — ยังเรียกได้ถ้า 9router ยังมี
  return toModelEntry({ modelId: name, label: name, isDefault: false, vision: false, roles: [] });
}

/**
 * โมเดลของงานเบื้องหลัง — คืน `router:<modelId>` หรือ null ถ้าไม่ได้ตั้ง/ปิดอยู่
 * null แปลว่าให้ตัวเรียกใช้โมเดลเดิมของมัน (Grok/Gemini)
 */
export async function taskModel(task) {
  const cfg = await routerConfig();
  if (!cfg.enabled || !cfg.baseUrl) return null;
  const name = String(cfg.tasks?.[task] ?? '').trim();
  if (!name) return null;
  return isRouterId(name) ? name : routerIdOf(name);
}

// ---------- เพดานรายวัน -------------------------------------------------------

/** วันนี้ตามเวลาไทย เป็น Date เที่ยงคืน UTC (คอลัมน์เป็น @db.Date) */
function todayBangkok() {
  const day = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  return new Date(`${day}T00:00:00.000Z`);
}

/** เพดานของ role — 0, ว่าง, หรือค่าที่ไม่ใช่ตัวเลข = ไม่จำกัด (คืน 0) */
export function limitFor(limits, role) {
  const n = Number(limits?.[role]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/**
 * ผู้ใช้คนนี้ยังเรียก 9router ได้อีกไหมวันนี้
 * @returns {Promise<{allowed:boolean, used:number, limit:number}>}
 */
export async function checkDailyLimit(user, limits) {
  const limit = limitFor(limits, user?.role);
  if (!user?.id || !limit) return { allowed: true, used: 0, limit: 0 };
  try {
    const row = await prisma.aiUsageDaily.findUnique({
      where: { userId_day_provider: { userId: user.id, day: todayBangkok(), provider: 'router' } },
    });
    const used = row?.requests ?? 0;
    return { allowed: used < limit, used, limit };
  } catch (err) {
    // นับไม่ได้ (ตารางยังไม่มี) — ไม่ควรทำให้แชตทั้งหน้าใช้ไม่ได้
    console.warn('[ai/router] อ่าน ai_usage_daily ไม่ได้:', err?.message);
    return { allowed: true, used: 0, limit };
  }
}

/** นับหนึ่งครั้ง — เรียกเมื่อ 9router ตอบรับคำขอแล้ว (HTTP 200) */
export async function recordUsage(user) {
  if (!user?.id) return;
  const day = todayBangkok();
  try {
    await prisma.aiUsageDaily.upsert({
      where: { userId_day_provider: { userId: user.id, day, provider: 'router' } },
      update: { requests: { increment: 1 } },
      create: { userId: user.id, day, provider: 'router', requests: 1 },
    });
  } catch (err) {
    console.warn('[ai/router] บันทึก ai_usage_daily ไม่ได้:', err?.message);
  }
}

/** ยอดใช้วันนี้รวมทุกคน — แสดงในการ์ดตั้งค่า */
export async function usageToday() {
  try {
    const agg = await prisma.aiUsageDaily.aggregate({
      where: { day: todayBangkok(), provider: 'router' },
      _sum: { requests: true },
      _count: { userId: true },
    });
    return { requests: agg._sum.requests ?? 0, users: agg._count.userId ?? 0 };
  } catch {
    return null;
  }
}

// ---------- งานอ่านรูป (OCR) ---------------------------------------------------

/**
 * ส่งรูปหนึ่งรูปพร้อมคำสั่งให้โมเดลของงาน OCR บน 9router (ไม่สตรีม)
 *
 * คืน null เมื่อไม่ได้ตั้งโมเดล OCR ไว้ — ตัวเรียกใช้ Gemini ตามเดิม
 * คืน { error, fallback } เมื่อเรียกไม่สำเร็จ — fallback = ให้ตัวเรียกลอง Gemini ต่อได้ไหม
 *
 * @returns {Promise<null|{text:string, model:string}|{error:string, fallback:boolean}>}
 */
export async function routerVision({ prompt, buffer, mimeType, timeoutMs = 45_000 }) {
  const id = await taskModel('ocr');
  if (!id) return null;
  const cfg = await routerConfig();
  const name = routerNameOf(id);

  let res;
  try {
    res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: routerHeaders(cfg.apiKey),
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model: name,
        temperature: 0,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: `data:${mimeType};base64,${buffer.toString('base64')}` } },
              { type: 'text', text: prompt },
            ],
          },
        ],
      }),
    });
  } catch (err) {
    return {
      error: err?.name === 'TimeoutError' ? '9router ไม่ตอบทันเวลา' : `ต่อ 9router ไม่ติด: ${err?.message}`,
      fallback: cfg.fallback,
    };
  }

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    console.error('[ai/router] ocr failed', name, res.status, detail.slice(0, 200));
    return { error: `9router ตอบกลับ HTTP ${res.status}`, fallback: cfg.fallback };
  }

  const payload = await res.json().catch(() => null);
  const content = payload?.choices?.[0]?.message?.content;
  const text = Array.isArray(content) ? content.map((p) => p?.text ?? '').join('') : String(content ?? '');
  if (!text.trim()) return { error: '9router ไม่ได้ส่งผลกลับมา', fallback: cfg.fallback };
  return { text, model: id };
}

// ---------- สถานะสำหรับหน้าตั้งค่า --------------------------------------------

/**
 * ทุกอย่างที่การ์ด 9router ในหน้าตั้งค่าต้องใช้ — token ถูกปิดบังเสมอ
 * ค่าเต็มไม่เคยออกจากเซิร์ฟเวอร์
 */
export async function routerAdminState() {
  const { readPublic } = await import('../settings.js');
  const [pub, cfg, rows, usage] = await Promise.all([
    readPublic('ai_router'),
    routerConfig(),
    savedRouterModels(),
    usageToday(),
  ]);
  const field = (key) => pub.find((p) => p.key === key) ?? {};
  const base = field('ai.router.baseUrl');
  const token = field('ai.router.apiKey');

  return {
    enabled: cfg.enabled,
    fallback: cfg.fallback,
    baseUrl: base.source === 'database' ? base.display ?? '' : '',
    baseUrlEnv: base.source === 'env' ? base.display : null,
    apiKey: { configured: Boolean(token.configured), display: token.display ?? null, source: token.source ?? 'none' },
    tasks: cfg.tasks,
    limits: cfg.limits,
    models: rows.map((r) => ({
      modelId: r.modelId,
      label: r.label,
      isDefault: r.isDefault,
      vision: r.vision,
      roles: r.roles ?? [],
    })),
    usage,
  };
}
