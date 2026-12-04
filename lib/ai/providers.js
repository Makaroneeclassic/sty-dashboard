/**
 * AI providers — xAI Grok and Google Gemini (§1.1 "AI Assistant (Grok + Gemini)"),
 * plus 9router: a self-hosted OpenAI-compatible gateway whose models are picked
 * on the settings page (lib/ai/router.js). Router model ids look like
 * `router:<model>` and fall back to Grok/Gemini when the router can't answer.
 *
 * Both are exposed through one interface, `streamChat()`, which yields plain
 * text deltas. The two APIs disagree on almost everything — role names, where
 * the system prompt goes, SSE payload shape — so the differences are absorbed
 * here and nothing above this file has to know which model answered.
 *
 * Nothing here throws for a missing key: `aiConfigured()` lets the UI hide
 * models that cannot run, and streamChat surfaces a Thai error message in the
 * stream instead of a stack trace in the user's chat window.
 */

/**
 * ความสามารถที่แต่ละโมเดลรองรับ
 *
 * หน้าจอใช้ค่านี้ตัดสินว่าจะโชว์ปุ่มไหนข้างช่องพิมพ์ — สลับโมเดลแล้วปุ่มเปลี่ยนตาม
 * ทันที ไม่ต้องมีรายชื่อโมเดลซ้ำอีกชุดฝั่ง client ที่ต้องตามแก้
 *
 *   vision   อ่านรูปภาพได้ (PNG, JPEG, WEBP, HEIC, HEIF)
 *   files    อ่าน PDF ได้
 *   image    สร้างรูปภาพจากข้อความได้
 */
export const AI_MODELS = [
  {
    id: 'grok-4',
    provider: 'xai',
    label: 'Grok 4',
    description: 'ตอบทั่วไป วิเคราะห์ตัวเลข และสรุปข้อมูลยาว',
    capabilities: { vision: true, files: false, image: false },
  },
  {
    id: 'grok-3-mini',
    provider: 'xai',
    label: 'Grok 3 Mini',
    description: 'เร็วและประหยัด เหมาะกับคำถามสั้น',
    capabilities: { vision: false, files: false, image: false },
  },
  // ชื่อรุ่นของ Gemini เปลี่ยนบ่อยและรุ่นเก่าถูกปิดไม่ให้ผู้ใช้ใหม่เรียก
  // จึงใช้ alias `-latest` ที่ Google ชี้ไปยังรุ่นที่ใช้ได้เสมอเป็นตัวหลัก
  // (ตรวจรุ่นที่เรียกได้จริงด้วย: npm run ai:check)
  {
    id: 'gemini-flash-latest',
    provider: 'gemini',
    label: 'Gemini Flash',
    description: 'เร็วมาก เหมาะกับงานประจำวันและร่างข้อความ',
    capabilities: { vision: true, files: true, image: true },
  },
  {
    id: 'gemini-pro-latest',
    provider: 'gemini',
    label: 'Gemini Pro',
    description: 'คิดเป็นขั้นตอน อ่านภาพและ PDF ยาวได้ และสร้างภาพได้',
    // เป็นค่าเริ่มต้นเพราะทำได้ครบทั้งอ่านภาพ อ่าน PDF และสร้างภาพ — ปุ่มข้างช่องพิมพ์
    // จึงใช้ได้ทุกปุ่มตั้งแต่เปิดหน้า ไม่ต้องสลับโมเดลก่อน
    default: true,
    capabilities: { vision: true, files: true, image: true },
  },
  {
    id: 'gemini-3.8-flash',
    provider: 'gemini',
    label: 'Gemini 3.8 Flash',
    description: 'รุ่นใหม่ล่าสุด เร็วและตอบละเอียดขึ้น',
    capabilities: { vision: true, files: true, image: true },
  },
];

/**
 * โมเดลที่ใช้สร้างภาพ — แยกจากโมเดลสนทนา เพราะเป็นคนละปลายทางของ Google
 *
 * ยืนยันกับคีย์จริงแล้วว่าเรียกได้ (list models + generateContent คืนภาพ 200)
 * รุ่น 2.5 ที่ใช้เดิมยังเรียกได้อยู่ แต่เป็นตระกูลเก่าและคืน part ข้อความปนมาด้วย
 * ส่วนรุ่นนี้คืนภาพตรง ๆ และเร็วกว่า 3-pro-image ประมาณสองเท่าในการทดสอบเดียวกัน
 */
export const IMAGE_MODEL = 'gemini-3.1-flash-image';

/**
 * โมเดลเริ่มต้นของการวิเคราะห์แบบ JSON มีโครงสร้าง (completeJson)
 *
 * ตรึงชื่อรุ่นไว้ ไม่ใช้ alias `-latest` เพราะผลที่เก็บไว้บันทึกชื่อรุ่นกำกับด้วย
 * — alias ที่ขยับไปรุ่นใหม่เงียบ ๆ จะทำให้ผลเก่าอ้างรุ่นที่ไม่ได้คิดมันขึ้นมา
 */
export const JSON_MODEL = 'gemini-3.8-flash';

/** ชนิดไฟล์ที่แนบได้ แยกตามความสามารถที่ต้องใช้ */
export const ATTACHMENT_TYPES = {
  vision: {
    label: 'รูปภาพ',
    accept: 'image/png,image/jpeg,image/webp,image/heic,image/heif',
    mimes: ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/heic', 'image/heif'],
    maxMb: 20,
  },
  files: {
    label: 'เอกสาร PDF',
    accept: 'application/pdf',
    mimes: ['application/pdf'],
    // Gemini รับ context ได้ระดับล้านโทเค็น ไฟล์ใหญ่จึงไม่ใช่ปัญหาของโมเดล
    // แต่ inline_data ต้องเข้ารหัส base64 ทั้งก้อนในคำขอเดียว จึงจำกัดไว้ที่นี่
    maxMb: 30,
  },
  /**
   * ไฟล์เอกสารที่ระบบแกะเป็นข้อความให้เองก่อนส่งเข้าโมเดล (ดู lib/office.js)
   *
   * ไม่ต้องใช้ความสามารถพิเศษของโมเดลเลย เพราะสิ่งที่ส่งไปคือข้อความล้วน —
   * โมเดลไหนก็อ่านได้ ต่างจาก PDF ที่ต้องให้โมเดลอ่านไฟล์เอง
   */
  documents: {
    label: 'ไฟล์เอกสาร',
    accept:
      '.docx,.xlsx,.txt,.md,.csv,.tsv,.rtf,.doc,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/plain,text/markdown,text/csv,application/rtf',
    mimes: [
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/msword',
      'text/plain',
      'text/markdown',
      'text/csv',
      'application/csv',
      'text/tab-separated-values',
      'application/json',
      'application/rtf',
      'text/rtf',
    ],
    maxMb: 15,
    // ทุกโมเดลอ่านได้ เพราะแกะเป็นข้อความตั้งแต่ตอนอัปโหลดแล้ว
    alwaysAvailable: true,
  },
};

/** ความสามารถของโมเดลหนึ่งตัว — ปลอดภัยเมื่อส่ง id ที่ไม่รู้จักมา
 *  (โมเดลของ 9router ต้องใช้ getModel() เพราะความสามารถอยู่ในฐานข้อมูล) */
export function capabilitiesOf(modelId) {
  return resolveModel(modelId)?.capabilities ?? { vision: false, files: false, image: false };
}

/** router.js ใช้ prisma — โหลดเมื่อจำเป็นเท่านั้น ไม่ให้ไฟล์นี้ลาก prisma ไปทุกที่ที่ import */
const loadRouter = () => import('./router.js');
const ROUTER_PREFIX = 'router:';
const isRouterModelId = (id) => typeof id === 'string' && id.startsWith(ROUTER_PREFIX);

const PROVIDER_META = {
  xai: { label: 'xAI Grok', settingKey: 'ai.xaiApiKey', envKey: 'XAI_API_KEY' },
  gemini: { label: 'Google Gemini', settingKey: 'ai.geminiApiKey', envKey: 'GEMINI_API_KEY' },
};

/** API key ของผู้ให้บริการหนึ่งราย — อ่านจากหน้าตั้งค่าก่อน แล้วค่อย .env */
export async function apiKeyFor(provider) {
  const meta = PROVIDER_META[provider];
  if (!meta) return null;
  const { getSetting } = await import('@/lib/settings');
  return (await getSetting(meta.settingKey)) || process.env[meta.envKey] || null;
}

/** ผู้ให้บริการที่ตั้ง API key ไว้แล้ว — 9router นับเมื่อเปิดอยู่และเลือกโมเดลไว้อย่างน้อยหนึ่งตัว */
export async function aiConfigured() {
  const entries = await Promise.all(
    Object.entries(PROVIDER_META).map(async ([key, meta]) => ({
      key,
      label: meta.label,
      ready: Boolean(await apiKeyFor(key)),
    }))
  );
  const ready = entries.filter((e) => e.ready).map(({ key, label }) => ({ key, label }));

  const { routerChatModels } = await loadRouter();
  if ((await routerChatModels()).length > 0) ready.push({ key: 'router', label: '9router' });
  return ready;
}

/**
 * โมเดลที่เลือกใช้ได้จริงตอนนี้
 *
 * @param {string} [role] role ของผู้ใช้ — กรองโมเดลของ 9router ที่จำกัด role ไว้
 *   (ไม่ส่ง = ไม่กรอง ใช้ในหน้าตั้งค่า)
 */
export async function availableModels(role) {
  const enabled = new Set((await aiConfigured()).map((p) => p.key));
  const { routerChatModels } = await loadRouter();
  const routed = (await routerChatModels(role)).map((m) => ({ ...m, available: true }));

  // โมเดลของ 9router ที่ตั้งเป็นตัวตั้งต้น ชนะตัวตั้งต้นเดิม — หน้าแชตเลือกตัวแรกที่ default
  const routerHasDefault = routed.some((m) => m.default);
  const builtIn = AI_MODELS.map((m) => ({
    ...m,
    default: routerHasDefault ? false : m.default,
    available: enabled.has(m.provider),
  }));
  return [...routed, ...builtIn];
}

/**
 * หาโมเดลจาก id แบบ sync — ใช้ได้กับโมเดลในตัวเท่านั้น
 *
 * id ของ 9router คืนเป็นรูปขั้นต่ำ (ไม่รู้ชื่อที่แสดงและความสามารถ) แทนที่จะสลับ
 * ไปโมเดลตั้งต้นเงียบ ๆ — ที่ต้องการข้อมูลครบให้ใช้ getModel()
 */
export function resolveModel(modelId) {
  if (isRouterModelId(modelId)) {
    const name = modelId.slice(ROUTER_PREFIX.length);
    return {
      id: modelId,
      provider: 'router',
      routerModel: name,
      label: name,
      roles: [],
      capabilities: { vision: false, files: false, image: false },
    };
  }
  return AI_MODELS.find((m) => m.id === modelId) ?? AI_MODELS.find((m) => m.default) ?? AI_MODELS[0];
}

/** หาโมเดลจาก id พร้อมข้อมูลครบ รวมโมเดลของ 9router ที่อยู่ในฐานข้อมูล */
export async function getModel(modelId) {
  if (isRouterModelId(modelId)) {
    const { findRouterModel } = await loadRouter();
    return (await findRouterModel(modelId)) ?? resolveModel(modelId);
  }
  return resolveModel(modelId);
}

/**
 * Stream a completion.
 *
 * @param {{model: string, system: string, messages: Array<{role:string, content:string}>, signal?: AbortSignal}} opts
 * @returns {AsyncGenerator<{delta?: string, usage?: object, error?: string}>}
 */
/**
 * ผู้ให้บริการไม่รับคำขอจากประเทศที่เซิร์ฟเวอร์ตั้งอยู่
 *
 * Gemini ตอบ 400 FAILED_PRECONDITION พร้อมข้อความนี้เมื่อ IP ต้นทางอยู่นอกประเทศ
 * ที่เปิดให้ใช้ — เครื่องที่รันอยู่ในไทยเรียกได้ปกติ แต่เซิร์ฟเวอร์จริงอยู่คนละประเทศ
 * ปัญหานี้จึงโผล่เฉพาะบนของจริง และไม่มีทางเจอตอนพัฒนา
 */
export function isRegionBlocked(err) {
  return /User location is not supported|FAILED_PRECONDITION/i.test(String(err?.message ?? ''));
}

/** โมเดลตัวแรกของผู้ให้บริการอื่นที่ตั้ง API key ไว้แล้ว */
async function fallbackModel(exceptProvider) {
  for (const candidate of AI_MODELS) {
    if (candidate.provider === exceptProvider) continue;
    if (await apiKeyFor(candidate.provider)) return candidate;
  }
  return null;
}

/**
 * โมเดลสำรองของ 9router — ตัวตั้งต้นเดิมก่อน (Gemini Pro) ถ้าตั้ง key ไว้
 * ไม่งั้นตัวแรกที่มี key
 */
async function primaryModel() {
  const preferred = AI_MODELS.find((m) => m.default);
  if (preferred && (await apiKeyFor(preferred.provider))) return preferred;
  return fallbackModel(null);
}

/**
 * @param {object} opts
 * @param {{id:string, role:string}} [opts.user] ผู้ใช้ที่ถาม — ใช้คุมเพดานรายวันของ 9router
 *   (งานเบื้องหลังไม่ส่งมา จึงไม่ถูกนับเพดาน)
 */
export async function* streamChat({ model: modelId, system, messages, signal, user, tools }) {
  if (isRouterModelId(modelId)) {
    yield* streamViaRouter({ modelId, system, messages, signal, user, tools });
    return;
  }

  const model = resolveModel(modelId);
  const meta = PROVIDER_META[model.provider];
  const apiKey = await apiKeyFor(model.provider);

  if (!apiKey) {
    yield {
      error: `ยังไม่ได้ตั้งค่า API key ของ ${meta.label} จึงยังใช้ ${model.label} ไม่ได้ — ตั้งได้ที่หน้า ตั้งค่าระบบ`,
    };
    return;
  }

  const run = (m, key) =>
    m.provider === 'gemini'
      ? streamGemini({ model: m, apiKey: key, system, messages, signal })
      : streamXai({ model: m, apiKey: key, system, messages, signal, tools });

  let sentAnything = false;
  try {
    for await (const chunk of run(model, apiKey)) {
      if (chunk.delta) sentAnything = true;
      yield chunk;
    }
  } catch (err) {
    if (err?.name === 'AbortError') return;
    console.error('[ai] stream failed', model.id, err?.message);

    /**
     * ถูกบล็อกตามพื้นที่ = โมเดลนี้ใช้ไม่ได้เลยจากเซิร์ฟเวอร์นี้ ไม่ใช่ความผิดพลาดชั่วคราว
     * จึงสลับไปผู้ให้บริการอื่นให้เอง แทนที่จะให้ผู้ใช้เจอหน้าจอพังแล้วต้องเดาเองว่า
     * ต้องไปสลับโมเดลตรงไหน — แต่บอกให้รู้ด้วยว่าคำตอบมาจากโมเดลอื่น
     *
     * ลองใหม่เฉพาะตอนที่ยังไม่ได้ส่งข้อความออกไปเลย ไม่งั้นผู้ใช้จะเห็นคำตอบสองชุดต่อกัน
     */
    if (isRegionBlocked(err) && !sentAnything) {
      const alternative = await fallbackModel(model.provider);
      if (alternative) {
        const altKey = await apiKeyFor(alternative.provider);
        yield { notice: `${model.label} ใช้จากเซิร์ฟเวอร์นี้ไม่ได้ — ตอบด้วย ${alternative.label} แทน` };
        try {
          for await (const chunk of run(alternative, altKey)) yield chunk;
          return;
        } catch (retryErr) {
          if (retryErr?.name === 'AbortError') return;
          console.error('[ai] fallback failed', alternative.id, retryErr?.message);
        }
      }
      yield {
        error:
          `${model.label} ใช้จากเซิร์ฟเวอร์นี้ไม่ได้ เพราะผู้ให้บริการไม่เปิดให้เรียกจากประเทศที่เซิร์ฟเวอร์ตั้งอยู่ — ` +
          'เลือกโมเดลอื่นจากรายการ หรือตั้ง API key ของผู้ให้บริการอื่นที่หน้า ตั้งค่าระบบ',
      };
      return;
    }

    yield { error: `เรียก ${model.label} ไม่สำเร็จ: ${err?.message ?? 'ไม่ทราบสาเหตุ'}` };
  }
}

/**
 * เรียกโมเดลแบบรอคำตอบทั้งก้อน (ไม่สตรีม)
 *
 * ใช้กับงานเบื้องหลังที่ไม่มีใครนั่งดูตัวอักษรไหลทีละตัว เช่น วิเคราะห์ผลงานวิดีโอ
 * หรืออ่านยอดเงินจากรูปบิล — ใช้ streamChat เป็นฐานเดียวกันเพื่อไม่ให้มีโค้ดเรียก
 * ผู้ให้บริการสองชุดที่ต้องตามแก้คู่กัน
 *
 * @returns {Promise<{text: string, model: string, usage: object|null, error: string|null}>}
 */
export async function completeChat({ model: modelId, task, system, messages, signal }) {
  // ไม่ได้ระบุโมเดล + บอกว่าเป็นงานอะไร → ใช้โมเดลของงานนั้นที่ตั้งไว้บน 9router (ถ้ามี)
  if (!modelId && task) {
    const { taskModel } = await loadRouter();
    modelId = (await taskModel(task)) ?? undefined;
  }
  const model = resolveModel(modelId);
  let text = '';
  let usage = null;
  let error = null;

  for await (const chunk of streamChat({ model: model.id, system, messages, signal })) {
    if (chunk.error) {
      error = chunk.error;
      break;
    }
    if (chunk.delta) text += chunk.delta;
    if (chunk.usage) usage = chunk.usage;
  }

  return { text: text.trim(), model: model.id, usage, error };
}

// ---------- 9router (OpenAI-compatible) --------------------------------------

/** ความผิดพลาดของ 9router ที่ควรสลับไปโมเดลสำรอง — `reason` เป็นข้อความไทยสั้น ๆ */
class RouterUnavailable extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

/** ยอมรอ 9router ตอบหัวคำขอได้นานเท่านี้ — หลังจากนั้นถือว่าต่อไม่ติดแล้วสลับไปตัวสำรอง */
const ROUTER_CONNECT_TIMEOUT_MS = 20_000;

/**
 * สตรีมจาก 9router — POST {baseUrl}/v1/chat/completions แบบ stream
 *
 * สลับไปโมเดลหลัก (Grok/Gemini) ให้เองเมื่อ fallback เปิดอยู่ และยังไม่ได้ส่งข้อความ
 * ออกไปเลย: 9router ปิดอยู่, ต่อไม่ติด, token ใช้ไม่ได้, ตอบ error, หรือผู้ใช้ชนเพดานรายวัน
 * — พร้อม notice บอกผู้ใช้ว่าคำตอบมาจากโมเดลอื่น
 */
async function* streamViaRouter({ modelId, system, messages, signal, user, tools }) {
  const router = await loadRouter();
  const cfg = await router.routerConfig();
  const model = await getModel(modelId);

  async function* fallBack(reason) {
    if (signal?.aborted) return;
    if (cfg.fallback) {
      const alt = await primaryModel();
      if (alt) {
        yield { notice: `9router ${reason} — ตอบด้วย ${alt.label} แทน` };
        yield* streamChat({ model: alt.id, system, messages, signal, tools });
        return;
      }
    }
    yield {
      error:
        `ใช้ ${model.label} ไม่ได้: 9router ${reason}` +
        (cfg.fallback ? ' และยังไม่ได้ตั้ง API key ของ Grok หรือ Gemini ไว้สำรอง' : ''),
    };
  }

  if (!cfg.enabled) return yield* fallBack('ปิดอยู่');
  if (!cfg.baseUrl) return yield* fallBack('ยังไม่ได้ตั้งที่อยู่');
  if (user && !router.roleAllowed(model, user.role)) return yield* fallBack('ไม่เปิดโมเดลนี้ให้ตำแหน่งของคุณ');

  if (user) {
    const quota = await router.checkDailyLimit(user, cfg.limits);
    if (!quota.allowed) return yield* fallBack(`ใช้ครบเพดานวันนี้แล้ว (${quota.limit} ครั้ง)`);
  }

  let sentAnything = false;
  try {
    for await (const chunk of streamOpenAiCompatible({
      url: `${cfg.baseUrl}/chat/completions`,
      apiKey: cfg.apiKey,
      modelName: model.routerModel,
      system,
      messages,
      signal,
      connectTimeoutMs: ROUTER_CONNECT_TIMEOUT_MS,
      onAccepted: () => (user ? router.recordUsage(user) : null),
      tools,
    })) {
      if (chunk.delta) sentAnything = true;
      yield chunk;
    }
  } catch (err) {
    if (signal?.aborted || err?.name === 'AbortError') return;
    console.error('[ai] 9router failed', model.routerModel, err?.message);
    // ส่งไปครึ่งทางแล้ว — สลับตอนนี้ผู้ใช้จะเห็นคำตอบสองชุดต่อกัน
    if (sentAnything) {
      yield { error: `9router ตัดกลางคัน: ${err?.message ?? 'ไม่ทราบสาเหตุ'}` };
      return;
    }
    yield* fallBack(routerReason(err));
  }
}

/** แปลความผิดพลาดของ fetch/HTTP เป็นเหตุผลภาษาไทยสั้น ๆ */
function routerReason(err) {
  const status = err?.status;
  if (status === 401 || status === 403) return 'ไม่รับ token (ตรวจ Token ที่หน้าตั้งค่า)';
  if (status === 429) return 'ถูกจำกัดอัตราการเรียก (429)';
  if (status === 404) return 'ไม่รู้จักโมเดลนี้ (404)';
  if (status) return `ตอบกลับ HTTP ${status}`;
  if (err?.name === 'TimeoutError' || err?.message === 'connect-timeout') return 'ไม่ตอบภายใน 20 วินาที';
  return 'ต่อไม่ติด';
}

// ---------- xAI (OpenAI-compatible) ------------------------------------------

function streamXai({ model, apiKey, system, messages, signal, tools }) {
  return streamOpenAiCompatible({
    url: 'https://api.x.ai/v1/chat/completions',
    apiKey,
    modelName: model.id,
    system,
    messages,
    signal,
    tools,
  });
}

/** รอบสูงสุดที่โมเดลเรียกเครื่องมือได้ต่อหนึ่งคำถาม — รอบสุดท้ายไม่ส่ง tools ไป บังคับให้ตอบ */
const MAX_TOOL_ROUNDS = 6;

/**
 * สตรีม chat/completions ตามสเปกของ OpenAI — ใช้ร่วมกันระหว่าง xAI และ 9router
 *
 * ถ้าส่ง `tools` มา (lib/ai/tools.js) จะวนรอบ tool calling ให้เอง: โมเดลขอเรียกเครื่องมือ
 * → รันฝั่งเซิร์ฟเวอร์ด้วยสิทธิ์ของผู้ใช้ → ส่งผลกลับ → โมเดลตอบ (หรือขอเรียกอีก)
 * ระหว่างนั้น yield `{ status }` ให้หน้าจอบอกว่ากำลังค้นอะไร
 *
 * connectTimeoutMs คุมเฉพาะช่วงรอหัวคำตอบ ไม่ใช่ทั้งสตรีม (คำตอบยาวใช้เวลาเป็นนาทีได้)
 * HTTP error ถูก throw พร้อม `status` ให้ตัวเรียกแยกได้ว่าเป็น token ผิดหรืออย่างอื่น
 */
async function* streamOpenAiCompatible({
  url,
  apiKey,
  modelName,
  system,
  messages,
  signal,
  connectTimeoutMs,
  onAccepted,
  tools,
}) {
  const fullSystem = [system, tools?.guidance].filter(Boolean).join('\n\n');
  const convo = [
    ...(fullSystem ? [{ role: 'system', content: fullSystem }] : []),
    ...messages.map((m) => ({ role: m.role, content: xaiContent(m) })),
  ];
  const usage = { promptTokens: 0, completionTokens: 0 };
  let useTools = Boolean(tools?.definitions?.length);

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const lastRound = round === MAX_TOOL_ROUNDS - 1;
    const out = { toolCalls: [], text: '' };
    const body = {
      model: modelName,
      stream: true,
      stream_options: { include_usage: true },
      temperature: 0.6,
      messages: convo,
      ...(useTools && !lastRound ? { tools: tools.definitions, tool_choice: 'auto' } : {}),
    };

    try {
      yield* streamOpenAiRound({
        url,
        apiKey,
        body,
        signal,
        connectTimeoutMs,
        onAccepted: round === 0 ? onAccepted : null,
        out,
        usage,
      });
    } catch (err) {
      // โมเดลบางตัวบน 9router ไม่รับ tools (ตอบ 400) — ถามใหม่แบบไม่มีเครื่องมือ ดีกว่าพังทั้งคำถาม
      if (round === 0 && useTools && err?.status === 400) {
        console.warn('[ai] model rejected tools, retrying without', modelName, err.message);
        useTools = false;
        round = -1;
        continue;
      }
      throw err;
    }

    if (out.toolCalls.length === 0 || !useTools) break;

    convo.push({
      role: 'assistant',
      content: out.text || null,
      tool_calls: out.toolCalls.map((c) => ({
        id: c.id,
        type: 'function',
        function: { name: c.name, arguments: c.arguments || '{}' },
      })),
    });

    for (const call of out.toolCalls) {
      if (signal?.aborted) return;
      let args = {};
      try {
        args = call.arguments ? JSON.parse(call.arguments) : {};
      } catch {
        args = {};
      }
      yield { status: `${tools.labelOf(call.name)}…` };
      const result = await tools.run(call.name, args);
      // ผลที่ยาวเกินไปกินโทเค็นรอบถัดไปหมด — เครื่องมือจำกัดแถวอยู่แล้ว นี่คือกันชนชั้นสุดท้าย
      let content = JSON.stringify(result);
      if (content.length > 60_000) content = `${content.slice(0, 60_000)}…(ตัดเพราะยาวเกิน)`;
      convo.push({ role: 'tool', tool_call_id: call.id, content });
    }
  }

  if (usage.promptTokens || usage.completionTokens) yield { usage };
}

/** หนึ่งคำขอไป chat/completions — yield ข้อความ และเก็บ tool_calls ที่โมเดลขอไว้ใน `out` */
async function* streamOpenAiRound({ url, apiKey, body, signal, connectTimeoutMs, onAccepted, out, usage }) {
  let fetchSignal = signal;
  let timer = null;
  if (connectTimeoutMs) {
    const ctrl = new AbortController();
    timer = setTimeout(() => ctrl.abort(new Error('connect-timeout')), connectTimeoutMs);
    if (signal) {
      if (signal.aborted) ctrl.abort(signal.reason);
      else signal.addEventListener('abort', () => ctrl.abort(signal.reason), { once: true });
    }
    fetchSignal = ctrl.signal;
  }

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      },
      signal: fetchSignal,
      body: JSON.stringify(body),
    });
  } catch (err) {
    // หมดเวลารอหัวคำตอบ — แยกจากการที่ผู้ใช้กดหยุดเอง
    if (fetchSignal?.reason?.message === 'connect-timeout' && !signal?.aborted) {
      throw new Error('connect-timeout');
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    const error = new Error(`HTTP ${res.status} ${detail.slice(0, 200)}`);
    error.status = res.status;
    throw error;
  }

  await onAccepted?.();

  // tool_calls มาเป็นชิ้น ๆ ตาม index — ชื่อมากับชิ้นแรก arguments ต่อกันทีละท่อน
  const calls = [];
  for await (const data of readSse(res)) {
    if (data === '[DONE]') break;
    let json;
    try {
      json = JSON.parse(data);
    } catch {
      continue;
    }
    const d = json.choices?.[0]?.delta;
    if (d?.content) {
      out.text += d.content;
      yield { delta: d.content };
    }
    for (const tc of d?.tool_calls ?? []) {
      const i = tc.index ?? calls.length;
      const slot = (calls[i] ??= { id: null, name: '', arguments: '' });
      if (tc.id) slot.id = tc.id;
      if (tc.function?.name) slot.name += tc.function.name;
      if (tc.function?.arguments) slot.arguments += tc.function.arguments;
    }
    if (json.usage) {
      usage.promptTokens += json.usage.prompt_tokens ?? 0;
      usage.completionTokens += json.usage.completion_tokens ?? 0;
    }
  }

  out.toolCalls = calls
    .filter((c) => c?.name)
    .map((c, i) => ({ ...c, id: c.id || `call_${Date.now()}_${i}` }));
}

/**
 * แปลงข้อความหนึ่งช่องเป็น content ของ xAI
 *
 * ข้อความล้วนส่งเป็นสตริงตามเดิม ไม่ห่อเป็นอาร์เรย์โดยไม่จำเป็น — คำขอส่วนใหญ่
 * ไม่มีไฟล์แนบ และรูปแบบสตริงคือทางที่ทั้งสองฝั่งรองรับแน่นอนที่สุด
 *
 * xAI ทำตามสเปกของ OpenAI: รูปเป็น image_url ที่รับ data URI ได้ ต่างจาก Gemini
 * ที่ใช้ inline_data — และรับเฉพาะรูป ไม่รับ PDF จึงกรองทิ้งตรงนี้
 */
function xaiContent(message) {
  const files = message.attachments ?? [];
  const images = files.filter((f) => f?.data && f?.mimeType?.startsWith('image/'));
  const docs = files.filter((f) => f?.text);

  // เอกสารถูกแกะเป็นข้อความแล้ว จึงต่อเข้ากับคำถามได้ตรง ๆ ทุกโมเดล
  const text = [...docs.map(documentBlock), message.content?.trim()].filter(Boolean).join('\n\n');

  if (images.length === 0) return text || (message.content ?? '');

  return [
    ...images.map((f) => ({
      type: 'image_url',
      image_url: { url: `data:${f.mimeType};base64,${f.data}` },
    })),
    { type: 'text', text: text || '(ไม่มีข้อความ)' },
  ];
}

/** ข้อความของไฟล์เอกสารหนึ่งไฟล์ พร้อมกรอบบอกว่าเป็นเนื้อหาจากไฟล์ไหน */
function documentBlock(file) {
  return [
    `[เนื้อหาจากไฟล์แนบ: ${file.name ?? 'เอกสาร'}]`,
    file.text,
    file.truncated ? '[...ตัดมาเฉพาะช่วงต้นของไฟล์ เนื้อหายาวเกินกว่าจะส่งทั้งหมด]' : '',
  ]
    .filter(Boolean)
    .join('\n');
}

// ---------- Google Gemini -----------------------------------------------------

const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta';

/**
 * generationConfig ของ Gemini หนึ่งรุ่น
 *
 * ตระกูล 3.x เลิกรับ `temperature` แล้ว (ส่งไปก็ถูกเพิกเฉย) และใช้ `thinkingConfig.thinkingLevel`
 * คุมความละเอียดของการคิดแทน ส่วน alias `-latest` ชี้ไปรุ่น 3.x เช่นกัน จึงถือเป็น
 * พวกเดียวกัน — ที่เหลือคือรุ่นเก่าที่ยังรับ temperature อยู่
 *
 * แยกเป็นฟังก์ชันเพราะทั้ง streamGemini และ completeJson ต้องตัดสินเรื่องเดียวกัน
 * ถ้าปล่อยให้แต่ละที่ส่ง config ของตัวเอง รุ่นใหม่ที่เพิ่มเข้ามาจะหลุดไปที่เดียว
 */
const isModernGemini = (modelId) => /^gemini-(?:[3-9]|\d\d)/.test(modelId) || modelId.includes('-latest');

/**
 * สองปลายทางรับรูปไม่เหมือนกัน (ทดสอบกับ API จริงแล้วทั้งสี่แบบ):
 *
 *   generateContent / streamGenerateContent  →  generationConfig.thinkingConfig.thinkingLevel
 *   interactions                              →  generation_config.thinking_level (แบน)
 *
 * เดิมใช้รูปแบนกับทั้งคู่ — แชตทุกรุ่นจึงตอบ 400 "Unknown name thinking_level at
 * 'generation_config'" ส่วนถ้าใช้รูปซ้อนกับ interactions ก็ได้ 400 "Unknown parameter
 * 'thinkingConfig'" กลับมาเช่นกัน
 */
function geminiGenerationConfig(modelId) {
  return isModernGemini(modelId) ? { thinkingConfig: { thinkingLevel: 'low' } } : { temperature: 0.6 };
}

function interactionsGenerationConfig(modelId) {
  return isModernGemini(modelId) ? { thinking_level: 'low' } : { temperature: 0.6 };
}

async function* streamGemini({ model, apiKey, system, messages, signal }) {
  const url = `${GEMINI_ENDPOINT}/models/${model.id}:streamGenerateContent?alt=sse`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
    signal,
    body: JSON.stringify({
      // Gemini calls the assistant "model" and carries the system prompt in its
      // own field rather than as the first message.
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      contents: messages.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: geminiParts(m),
      })),
      generationConfig: geminiGenerationConfig(model.id),
    }),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status} ${detail.slice(0, 200)}`);
  }

  for await (const data of readSse(res)) {
    let json;
    try {
      json = JSON.parse(data);
    } catch {
      continue;
    }
    const parts = json.candidates?.[0]?.content?.parts ?? [];
    for (const part of parts) {
      if (part.text) yield { delta: part.text };
    }
    if (json.usageMetadata) {
      yield {
        usage: {
          promptTokens: json.usageMetadata.promptTokenCount,
          completionTokens: json.usageMetadata.candidatesTokenCount,
        },
      };
    }
  }
}

/**
 * แปลงข้อความหนึ่งช่องเป็น parts ของ Gemini
 *
 * ไฟล์แนบถูกส่งเป็น inline_data (base64) ในคำขอเดียวกับข้อความ — ไม่ได้อัปโหลดไป
 * Files API ก่อน เพราะไฟล์ของเราอยู่บน R2 อยู่แล้วและมีอายุสั้น การอัปโหลดซ้ำไป
 * ที่ Google เพิ่มอีกขั้นโดยไม่ได้อะไรกลับมา
 *
 * ไฟล์ต้องมาก่อนข้อความ — Google แนะนำให้วางสื่อไว้หน้าคำถามเมื่อถามเกี่ยวกับสื่อนั้น
 */
function geminiParts(message) {
  const parts = [];

  for (const file of message.attachments ?? []) {
    // ไฟล์เอกสารมาเป็นข้อความที่แกะไว้แล้ว ไม่ใช่ไบต์ (ดู lib/office.js)
    if (file?.text) {
      parts.push({ text: documentBlock(file) });
      continue;
    }
    if (!file?.data || !file?.mimeType) continue;
    parts.push({ inline_data: { mime_type: file.mimeType, data: file.data } });
  }

  if (message.content?.trim()) parts.push({ text: message.content });
  // Gemini ปฏิเสธ content ที่ไม่มี parts เลย — ข้อความว่างที่มีแต่ไฟล์จึงต้องมีข้อความกำกับ
  if (parts.length === 0) parts.push({ text: '(ไม่มีข้อความ)' });

  return parts;
}

/**
 * สร้างภาพจากข้อความ
 *
 * ใช้ generateContent กับโมเดลที่คืนภาพได้ แล้วดึง inline_data ออกมา
 * — ไม่ใช่ปลายทางเดียวกับการสนทนา จึงแยกฟังก์ชันไว้ไม่ปนกับ streamChat
 *
 * @param {{ prompt: string, signal?: AbortSignal, aspectRatio?: string }} opts
 * @returns {Promise<{images: Array<{mimeType:string, data:string}>, text: string}|{error:string}>}
 */
export async function generateImage({ prompt, signal, aspectRatio }) {
  const apiKey = await apiKeyFor('gemini');
  if (!apiKey) {
    return { error: 'ยังไม่ได้ตั้งค่า API key ของ Google Gemini — ตั้งได้ที่หน้า ตั้งค่าระบบ' };
  }
  if (!prompt?.trim()) return { error: 'กรุณาพิมพ์คำอธิบายภาพที่ต้องการ' };

  const url = `${GEMINI_ENDPOINT}/models/${IMAGE_MODEL}:generateContent`;

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      signal: signal ?? AbortSignal.timeout(120_000),
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          responseModalities: ['TEXT', 'IMAGE'],
          // เช่น '9:16' สำหรับภาพแนวตั้งแบบคลิป TikTok — ไม่ส่ง = ให้โมเดลเลือกเอง (มักเป็นสี่เหลี่ยมจัตุรัส)
          ...(aspectRatio ? { imageConfig: { aspectRatio } } : {}),
        },
      }),
    });
  } catch (err) {
    return {
      error:
        err.name === 'TimeoutError'
          ? 'สร้างภาพไม่ทันเวลา ลองใหม่อีกครั้ง'
          : `เรียกบริการสร้างภาพไม่สำเร็จ: ${err.message}`,
    };
  }

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    // ข้อความจาก Google ยาวและเป็น JSON — ตัดให้พอเข้าใจว่าเกิดอะไร
    return { error: `สร้างภาพไม่สำเร็จ (HTTP ${res.status}) ${detail.slice(0, 180)}` };
  }

  const payload = await res.json().catch(() => null);
  const parts = payload?.candidates?.[0]?.content?.parts ?? [];

  const images = parts
    .map((p) => p.inline_data ?? p.inlineData)
    .filter((d) => d?.data)
    .map((d) => ({ mimeType: d.mime_type ?? d.mimeType ?? 'image/png', data: d.data }));

  if (images.length === 0) {
    const refusal = parts.map((p) => p.text).filter(Boolean).join(' ').trim();
    return {
      error: refusal
        ? `บริการไม่ได้สร้างภาพให้: ${refusal.slice(0, 200)}`
        : 'บริการไม่ได้ส่งภาพกลับมา ลองปรับคำอธิบายแล้วสั่งใหม่',
    };
  }

  return { images, text: parts.map((p) => p.text).filter(Boolean).join('\n').trim() };
}

/**
 * เรียก Gemini แล้วบังคับให้ตอบเป็น JSON ตาม schema ที่กำหนด
 *
 * ใช้ Interactions API (`/v1beta/interactions`) ไม่ใช่ `:generateContent` เพราะเป็น
 * ปลายทางเดียวที่รับ `response_format` แบบ json_schema — โมเดลจึงตอบเป็นโครงสร้าง
 * ที่ UI จัดกลุ่มและเรียงลำดับได้ ไม่ใช่ Markdown ก้อนเดียวที่ต้องแกะด้วย regex
 *
 * ที่เดียวในระบบที่พูด API นี้ — ที่อื่นใช้ streamChat/completeChat ตามเดิม
 *
 * ไม่ throw: ความล้มเหลวคืนเป็น `{ error }` ภาษาไทย เหมือน generateImage
 * เพราะผู้เรียกเป็น route ที่ต้องแปลงเป็น HTTP status ไม่ใช่ปล่อย stack trace ขึ้นหน้า
 *
 * @param {{model?: string, system?: string, prompt: string, schema: object, signal?: AbortSignal}} opts
 * @returns {Promise<{data: object, model: string, usage: object|null}|{error: string}>}
 */
export async function completeJson({ model: modelId, system, prompt, schema, signal }) {
  const apiKey = await apiKeyFor('gemini');
  if (!apiKey) {
    return { error: 'ยังไม่ได้ตั้งค่า API key ของ Google Gemini — ตั้งได้ที่หน้า ตั้งค่าระบบ' };
  }

  // รุ่นที่ส่งมาต้องเป็นของ Gemini — ปลายทางนี้ไม่มีฝั่ง xAI ให้สลับไป
  const model = resolveModel(modelId);
  const id = model.provider === 'gemini' ? model.id : JSON_MODEL;

  let res;
  try {
    res = await fetch(`${GEMINI_ENDPOINT}/interactions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      signal: signal ?? AbortSignal.timeout(120_000),
      body: JSON.stringify({
        model: id,
        input: prompt,
        ...(system ? { system_instruction: system } : {}),
        /**
         * schema วางลงตรง ๆ ไม่ห่อ { type:'json_schema', json_schema:{...} }
         *
         * รูปห่อแบบนั้นเป็นของ OpenAI — Interactions API ตอบ 400 กลับมาว่า
         * `The value 'json_schema' is not supported for 'type' at 'response_format'`
         * พร้อมรายการค่าที่รับจริง ซึ่งเป็นชนิดข้อมูลล้วน ๆ (object, array, string,
         * number, …) แปลว่าฟิลด์นี้คือ JSON Schema เอง ยืนยันด้วยการเรียกจริงแล้ว
         */
        response_format: schema,
        generation_config: interactionsGenerationConfig(id),
      }),
    });
  } catch (err) {
    if (err?.name === 'AbortError') return { error: 'ยกเลิกการวิเคราะห์แล้ว' };
    return {
      error:
        err.name === 'TimeoutError'
          ? 'วิเคราะห์ไม่ทันเวลา ลองย่อช่วงเดือนที่ขอแล้วสั่งใหม่'
          : `เรียกบริการวิเคราะห์ไม่สำเร็จ: ${err.message}`,
    };
  }

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    console.error('[ai] completeJson failed', id, res.status, detail.slice(0, 300));
    return { error: `วิเคราะห์ไม่สำเร็จ (HTTP ${res.status}) ${detail.slice(0, 180)}` };
  }

  const payload = await res.json().catch(() => null);
  const text = interactionText(payload);
  if (!text) return { error: 'บริการไม่ได้ส่งผลวิเคราะห์กลับมา ลองสั่งใหม่อีกครั้ง' };

  let data;
  try {
    data = JSON.parse(text);
  } catch {
    // schema บังคับไว้แล้วแต่ยังพลาดได้ — ตัดจบตรงนี้ดีกว่าให้ UI อ่าน undefined
    console.error('[ai] completeJson returned non-JSON', text.slice(0, 200));
    return { error: 'ผลวิเคราะห์ที่ได้กลับมาอ่านไม่ออก ลองสั่งใหม่อีกครั้ง' };
  }

  return { data, model: id, usage: interactionUsage(payload) };
}

/**
 * ข้อความคำตอบจาก Interactions API
 *
 * เอกสารของ Google บอกให้อ่าน `interaction.output_text` — แต่ของจริงจากคีย์เดียวกัน
 * ฟิลด์นั้นเป็น undefined ทดสอบยืนยันแล้ว จึงเดินเก็บจาก steps เอง:
 * `steps[] → type === 'model_output' → content[] → type === 'text'`
 * (ยังอ่าน output_text ก่อนเผื่อวันหนึ่ง Google ส่งมาจริงตามเอกสาร)
 *
 * ข้าม step ที่เป็นการคิด (thinking) — มันไม่ใช่คำตอบ และไม่ใช่ JSON
 */
function interactionText(payload) {
  if (typeof payload?.output_text === 'string' && payload.output_text.trim()) {
    return payload.output_text.trim();
  }

  const chunks = [];
  for (const step of payload?.steps ?? []) {
    if (step?.type && step.type !== 'model_output') continue;
    for (const part of step?.content ?? []) {
      if (part?.type === 'text' && part.text) chunks.push(part.text);
    }
  }
  return chunks.join('').trim();
}

/** usage ของ Interactions API — ชื่อฟิลด์ต่างจาก generateContent */
function interactionUsage(payload) {
  const u = payload?.usage ?? payload?.usage_metadata ?? payload?.usageMetadata;
  if (!u) return null;
  return {
    promptTokens: u.input_tokens ?? u.promptTokenCount ?? null,
    completionTokens: u.output_tokens ?? u.candidatesTokenCount ?? null,
  };
}

// ---------- Shared SSE reader -------------------------------------------------

/**
 * Yields the `data:` payload of each SSE event.
 *
 * ผู้ให้บริการสองรายขึ้นบรรทัดใหม่คนละแบบ: xAI ใช้ LF ส่วน Google ใช้ CRLF
 * ถ้ามองหาแต่ `\n\n` สตรีมของ Gemini จะไม่เจอขอบเฟรมเลยสักอัน บัฟเฟอร์จะโตไปเรื่อย ๆ
 * แล้วจบลงเงียบ ๆ โดยไม่มีข้อความและไม่มีข้อผิดพลาด — จึงแปลง CRLF เป็น LF
 * ตั้งแต่ตอนถอดรหัส แล้วค่อยหาขอบเฟรมแบบเดียวทั้งสองราย
 */
async function* readSse(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

    // Events are separated by a blank line; a chunk may split one in half.
    let boundary;
    while ((boundary = buffer.indexOf('\n\n')) !== -1) {
      const raw = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      for (const line of raw.split('\n')) {
        if (line.startsWith('data:')) yield line.slice(5).trim();
      }
    }
  }
}


/**
 * ถาม Gemini พร้อมให้ค้น Google Search เอง (grounding) — คืนข้อความ + แหล่งที่ค้นเจอ
 *
 * ใช้กับงานที่ต้องรู้เรื่องล่าสุดจริง (เทรนด์ TikTok สัปดาห์นี้) ซึ่งความรู้ในตัวโมเดลตามไม่ทัน
 * แยกจาก completeJson เพราะการค้นเว็บกับการบังคับรูปแบบ JSON ทำงานร่วมกันไม่เสถียร —
 * ขั้นค้นคืนเป็นข้อความ แล้วค่อยส่งต่อให้ completeJson จัดเป็นโครงสร้างอีกรอบ
 *
 * ไม่ throw: คืน `{ error }` ภาษาไทยเหมือน completeJson
 * @returns {Promise<{text: string, sources: {title: string, uri: string}[], model: string}|{error: string}>}
 */
export async function searchGrounded({ model: modelId = 'gemini-flash-latest', prompt, signal }) {
  const apiKey = await apiKeyFor('gemini');
  if (!apiKey) return { error: 'ยังไม่ได้ตั้งค่า API key ของ Google Gemini — ตั้งได้ที่หน้า ตั้งค่าระบบ' };

  let res;
  try {
    res = await fetch(`${GEMINI_ENDPOINT}/models/${modelId}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      signal: signal ?? AbortSignal.timeout(150_000),
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        tools: [{ google_search: {} }],
        generationConfig: geminiGenerationConfig(modelId),
      }),
    });
  } catch (err) {
    return { error: err?.name === 'TimeoutError' ? 'ค้นข้อมูลไม่ทันเวลา ลองใหม่อีกครั้ง' : `เรียก Gemini ไม่สำเร็จ: ${err.message}` };
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    console.error('[ai] searchGrounded failed', modelId, res.status, detail.slice(0, 300));
    return { error: `ค้นข้อมูลไม่สำเร็จ (HTTP ${res.status}) ${detail.slice(0, 180)}` };
  }
  const payload = await res.json().catch(() => null);
  const cand = payload?.candidates?.[0];
  const text = (cand?.content?.parts ?? []).map((p) => (p.thought ? '' : p.text ?? '')).join('').trim();
  if (!text) return { error: 'Gemini ไม่ได้ส่งผลการค้นกลับมา ลองใหม่อีกครั้ง' };

  const seen = new Set();
  const sources = [];
  for (const c of cand?.groundingMetadata?.groundingChunks ?? []) {
    const uri = c?.web?.uri;
    if (uri && !seen.has(uri)) {
      seen.add(uri);
      sources.push({ title: c.web.title || uri, uri });
    }
  }
  return { text, sources, model: modelId };
}
