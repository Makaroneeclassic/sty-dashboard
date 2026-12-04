/**
 * GET   /api/settings/router — สถานะการ์ด 9router (token ถูกปิดบัง)
 * PATCH /api/settings/router — บันทึกค่าตั้งค่า + รายการโมเดลที่เลือก
 *
 * body ของ PATCH:
 *   { enabled, baseUrl, apiKey, fallback, tasks: {งาน: modelId}, limits: {role: n},
 *     models: [{ modelId, label, isDefault, vision, roles }] }
 *
 *   apiKey  ไม่ส่ง / ค่าว่าง / ค่าที่ขึ้นต้นด้วย • = ไม่เปลี่ยน · null = ล้างค่า (กลับไปใช้ .env)
 *   models  แทนที่ทั้งชุด — ตัวที่ไม่อยู่ในรายการถูกเอาออก
 *
 * เฉพาะเจ้าของระบบและบริหาร เหมือน /api/settings
 */

import { authorize } from '@/lib/session';
import { prisma } from '@/lib/db';
import { writeSettings } from '@/lib/settings';
import { routerAdminState, ROUTER_TASKS, normaliseBaseUrl, routerNameOf } from '@/lib/ai/router';
import { ROLES } from '@/lib/rbac';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, forbidden, readJson, serverError } from '@/lib/json';

const canManage = (session) => session.role === 'owner' || session.role === 'management';

/** role ที่ตั้งเพดาน/สิทธิ์โมเดลได้ — ผู้ตรวจบัญชีไม่มีสิทธิ์ใช้แชตอยู่แล้ว */
const CHAT_ROLES = Object.keys(ROLES).filter((r) => !ROLES[r].readOnly);

export async function GET(request) {
  const { session, response } = await authorize(request, 'settings.manage');
  if (response) return response;
  if (!canManage(session)) return forbidden('ตั้งค่า 9router ได้เฉพาะบริหารขึ้นไป');
  try {
    return ok({ router: await routerAdminState() });
  } catch (err) {
    console.error('[api/settings/router GET]', err);
    return serverError();
  }
}

/** ตรวจและจัดรูปรายการโมเดล — คืน { models } หรือ { error } */
function cleanModels(raw) {
  if (!Array.isArray(raw)) return { models: [] };
  const seen = new Set();
  const models = [];
  for (const m of raw) {
    const modelId = String(m?.modelId ?? '').trim();
    if (!modelId) continue;
    if (modelId.length > 160) return { error: `ชื่อโมเดลยาวเกินไป: ${modelId.slice(0, 40)}…` };
    if (seen.has(modelId)) continue;
    seen.add(modelId);
    models.push({
      modelId,
      label: String(m?.label ?? '').trim().slice(0, 120) || modelId,
      isDefault: Boolean(m?.isDefault),
      vision: Boolean(m?.vision),
      roles: Array.isArray(m?.roles) ? [...new Set(m.roles.filter((r) => CHAT_ROLES.includes(r)))] : [],
    });
  }
  // ตัวตั้งต้นมีได้ตัวเดียว — เลือกมาหลายตัวให้ตัวแรกชนะ
  let defaultTaken = false;
  for (const m of models) {
    if (m.isDefault && defaultTaken) m.isDefault = false;
    if (m.isDefault) defaultTaken = true;
  }
  return { models };
}

function cleanTasks(raw) {
  const out = {};
  for (const task of Object.keys(ROUTER_TASKS)) {
    const v = routerNameOf(String(raw?.[task] ?? '').trim());
    if (v) out[task] = v.slice(0, 160);
  }
  return out;
}

function cleanLimits(raw) {
  const out = {};
  for (const role of CHAT_ROLES) {
    const n = Math.floor(Number(raw?.[role]));
    if (Number.isFinite(n) && n > 0) out[role] = Math.min(n, 100_000);
  }
  return out;
}

export async function PATCH(request) {
  const { session, response } = await authorize(request, 'settings.manage');
  if (response) return response;
  if (!canManage(session)) return forbidden('ตั้งค่า 9router ได้เฉพาะบริหารขึ้นไป');

  const body = await readJson(request);
  if (!body || typeof body !== 'object') return badRequest('ไม่มีข้อมูลที่จะบันทึก');

  const baseUrl = String(body.baseUrl ?? '').trim();
  if (baseUrl && !normaliseBaseUrl(baseUrl)) {
    return badRequest('ที่อยู่ 9router ต้องขึ้นต้นด้วย http:// หรือ https://');
  }

  const { models, error } = cleanModels(body.models);
  if (error) return badRequest(error);

  if (body.enabled && !baseUrl && !process.env.AI_ROUTER_BASE_URL) {
    return badRequest('กรอกที่อยู่ 9router ก่อนเปิดใช้');
  }
  if (body.enabled && models.length === 0) {
    return badRequest('เลือกโมเดลอย่างน้อย 1 ตัวก่อนเปิดใช้ 9router — กด "ทดสอบการเชื่อมต่อ" เพื่อดึงรายชื่อ');
  }

  const tasks = cleanTasks(body.tasks);
  const limits = cleanLimits(body.limits);

  const entries = {
    'ai.router.enabled': body.enabled ? '1' : '',
    'ai.router.fallback': body.fallback === false ? '0' : '',
    'ai.router.baseUrl': baseUrl,
    'ai.router.tasks': Object.keys(tasks).length ? JSON.stringify(tasks) : '',
    'ai.router.limits': Object.keys(limits).length ? JSON.stringify(limits) : '',
  };
  if (body.apiKey === null) entries['ai.router.apiKey'] = '';
  else if (typeof body.apiKey === 'string' && body.apiKey.trim()) entries['ai.router.apiKey'] = body.apiKey;

  try {
    const results = await writeSettings(entries, session.sub);

    await prisma.$transaction([
      prisma.aiRouterModel.deleteMany({ where: { modelId: { notIn: models.map((m) => m.modelId) } } }),
      ...models.map((m, i) =>
        prisma.aiRouterModel.upsert({
          where: { modelId: m.modelId },
          update: { ...m, sortOrder: i },
          create: { ...m, sortOrder: i },
        })
      ),
    ]);

    await writeAudit({
      session,
      action: 'settings.update',
      entityType: 'system_setting',
      // ไม่บันทึก token — บันทึกแค่ว่าคีย์ไหนถูกแตะและโมเดลอะไรถูกเลือก
      after: {
        keys: results.map((r) => `${r.key}:${r.action}`),
        routerModels: models.map((m) => m.modelId),
      },
      request,
    });

    return ok({ router: await routerAdminState() });
  } catch (err) {
    console.error('[api/settings/router PATCH]', err);
    if (err?.code === 'P2021') {
      return serverError('ยังไม่มีตาราง ai_router_models ในฐานข้อมูล — รัน npm run db:push ก่อน');
    }
    return serverError();
  }
}
