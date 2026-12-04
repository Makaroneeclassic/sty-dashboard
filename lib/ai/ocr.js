/**
 * อ่านข้อมูลจากรูปบิลด้วย AI (OCR)
 *
 * เรียก Gemini แบบ generateContent ตรง ๆ ไม่ผ่าน streamChat เพราะงานนี้ต้องส่ง
 * "รูปภาพ" เข้าไปด้วย ซึ่งเป็นรูปแบบข้อความคนละแบบกับที่ช่องแชทใช้ การยัดรูปเข้า
 * ทางเดิมจะทำให้โค้ดของแชท (ที่ทำงานดีอยู่แล้ว) ต้องรับสองรูปแบบโดยไม่จำเป็น
 *
 * **ผลลัพธ์เป็นเพียงค่าตั้งต้นให้คนตรวจ ไม่ใช่ตัวเลขสุดท้าย** บิลที่ถ่ายเบลอ ยับ
 * หรือมีหลายยอด (ก่อน VAT / รวม VAT / เงินทอน) ทำให้อ่านผิดได้เสมอ ระบบจึงเก็บค่าที่
 * อ่านได้ไว้คนละช่องกับที่คนกรอก (ocrAmount กับ amount) แล้วให้คนยืนยันก่อนบันทึก
 */

import { resolveModel, apiKeyFor } from './providers';
import { routerVision } from './router.js';

/** โมเดลที่อ่านรูปได้ — ต้องเป็นฝั่ง Gemini เท่านั้น */
const VISION_MODEL = 'gemini-flash-latest';

const PROMPT = `อ่านข้อมูลจากรูปใบเสร็จ/บิลนี้ แล้วตอบกลับเป็น JSON อย่างเดียว ห้ามมีข้อความอื่น

รูปแบบ:
{"amount": ตัวเลขยอดรวมสุทธิที่ต้องจ่าย, "date": "YYYY-MM-DD", "vendor": "ชื่อร้าน", "taxInvoiceNo": "เลขที่ใบกำกับภาษี", "confidence": 0.0-1.0}

กติกา:
- amount คือ "ยอดรวมสุทธิ" ที่ลูกค้าจ่ายจริง ไม่ใช่ยอดก่อน VAT และไม่ใช่เงินทอน
  ถ้าบิลมีคำว่า "รวมทั้งสิ้น" "ยอดสุทธิ" "Total" ให้ใช้ตัวเลขนั้น
- date คือวันที่บนบิล แปลง พ.ศ. เป็น ค.ศ. ให้ด้วย (2569 -> 2026)
- ช่องไหนอ่านไม่ออกให้ใส่ null อย่าเดา
- confidence คือความมั่นใจโดยรวม ถ้ารูปเบลอหรืออ่านยากให้ต่ำกว่า 0.5`;

/**
 * อ่านบิลจาก buffer ของรูป
 *
 * @param {Buffer} buffer
 * @param {string} mimeType เช่น image/jpeg
 * @returns {Promise<{amount:number|null, date:string|null, vendor:string|null,
 *   taxInvoiceNo:string|null, confidence:number|null, raw:string}|{error:string}>}
 */
export async function readReceipt(buffer, mimeType) {
  // ตั้งโมเดล OCR บน 9router ไว้ → ลองที่นั่นก่อน ไม่ได้ค่อยกลับมา Gemini (ถ้าเปิดสำรองไว้)
  const routed = await routerVision({ prompt: PROMPT, buffer, mimeType });
  if (routed?.text) return parseResult(routed.text);
  if (routed && !routed.fallback) return { error: `อ่านบิลไม่สำเร็จ: ${routed.error}` };

  const apiKey = await apiKeyFor('gemini');
  if (!apiKey) {
    return { error: 'ยังไม่ได้ตั้งค่า API key ของ Google Gemini — ตั้งได้ที่หน้า ตั้งค่าระบบ' };
  }

  const model = resolveModel(VISION_MODEL);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model.id}:generateContent`;

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(45_000),
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { text: PROMPT },
              { inline_data: { mime_type: mimeType, data: buffer.toString('base64') } },
            ],
          },
        ],
        generationConfig: {
          // อ่านตัวเลขจากบิลไม่ใช่งานที่ต้องการความสร้างสรรค์
          temperature: 0,
          responseMimeType: 'application/json',
        },
      }),
    });
  } catch (err) {
    return {
      error:
        err.name === 'TimeoutError'
          ? 'อ่านบิลไม่ทันเวลา ลองใหม่อีกครั้งหรือกรอกเอง'
          : `เรียกบริการอ่านบิลไม่สำเร็จ: ${err.message}`,
    };
  }

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    return { error: `อ่านบิลไม่สำเร็จ (HTTP ${res.status}) ${detail.slice(0, 120)}` };
  }

  const payload = await res.json().catch(() => null);
  const text = payload?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') ?? '';
  if (!text.trim()) return { error: 'อ่านบิลไม่ได้ — กรุณากรอกข้อมูลเอง' };

  return parseResult(text);
}

const ODOMETER_PROMPT = `อ่านเลขไมล์ (odometer) จากรูปหน้าปัดรถคันนี้ แล้วตอบเป็น JSON อย่างเดียว

รูปแบบ:
{"mileage": ตัวเลขจำนวนเต็ม, "unit": "km" หรือ "mile", "confidence": 0.0-1.0}

กติกา:
- อ่านเฉพาะเลขระยะทางสะสม (ODO) ไม่ใช่ trip meter (TRIP A / TRIP B) ซึ่งมักเป็นเลขสั้นกว่าและมีทศนิยม
- ตัดจุดทศนิยมทิ้ง เอาเฉพาะจำนวนเต็ม
- ถ้าเห็นหลายตัวเลขบนหน้าปัด ให้เลือกตัวที่เป็นระยะทางสะสม (ตัวเลขมากที่สุดและไม่มีทศนิยม)
- อ่านไม่ออกให้ใส่ null อย่าเดา
- ถ้ารูปเบลอ สะท้อนแสง หรือเห็นไม่ครบทุกหลัก ให้ confidence ต่ำกว่า 0.5`;

/**
 * อ่านเลขไมล์จากรูปหน้าปัดรถ
 *
 * ใช้ตอนคนขับถ่ายไมล์ก่อนออกรถและตอนจบงาน — เลขที่ได้เป็นค่าตั้งต้นให้คนยืนยัน
 * เหมือนกับการอ่านบิล เพราะหน้าปัดสะท้อนแสงหรือถ่ายเอียงทำให้อ่านผิดได้ง่าย
 * โดยเฉพาะเลข 8 กับ 6 และ 1 กับ 7
 *
 * @returns {Promise<{mileage:number|null, unit:string|null, confidence:number|null}|{error:string}>}
 */
export async function readOdometer(buffer, mimeType) {
  const result = await askVision(ODOMETER_PROMPT, buffer, mimeType, 'อ่านเลขไมล์');
  if (result.error) return result;

  const raw = Number(String(result.data?.mileage ?? '').replace(/[,\s]/g, ''));
  const mileage = Number.isFinite(raw) && raw > 0 ? Math.round(raw) : null;

  return {
    mileage,
    unit: result.data?.unit === 'mile' ? 'mile' : 'km',
    confidence: Number.isFinite(Number(result.data?.confidence)) ? Number(result.data.confidence) : null,
    raw: result.raw,
  };
}

/**
 * ถามโมเดลด้วยรูปหนึ่งใบแล้วคืน JSON ที่แปลงแล้ว
 * แยกออกมาเพราะทั้งการอ่านบิลและการอ่านไมล์ต่างกันแค่คำสั่งกับรูปแบบผลลัพธ์
 */
async function askVision(prompt, buffer, mimeType, what) {
  const routed = await routerVision({ prompt, buffer, mimeType });
  if (routed?.text) {
    const cleaned = routed.text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
    try {
      return { data: JSON.parse(cleaned), raw: cleaned.slice(0, 300) };
    } catch {
      if (!routed.fallback) return { error: `${what}ได้แต่แปลผลไม่สำเร็จ — กรุณากรอกเอง`, raw: cleaned.slice(0, 300) };
    }
  } else if (routed && !routed.fallback) {
    return { error: `${what}ไม่สำเร็จ: ${routed.error}` };
  }

  const apiKey = await apiKeyFor('gemini');
  if (!apiKey) {
    return { error: 'ยังไม่ได้ตั้งค่า API key ของ Google Gemini — ตั้งได้ที่หน้า ตั้งค่าระบบ' };
  }

  const model = resolveModel(VISION_MODEL);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model.id}:generateContent`;

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(45_000),
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              { inline_data: { mime_type: mimeType, data: buffer.toString('base64') } },
            ],
          },
        ],
        generationConfig: { temperature: 0, responseMimeType: 'application/json' },
      }),
    });
  } catch (err) {
    return {
      error:
        err.name === 'TimeoutError'
          ? `${what}ไม่ทันเวลา ลองใหม่อีกครั้งหรือกรอกเอง`
          : `เรียกบริการไม่สำเร็จ: ${err.message}`,
    };
  }

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    return { error: `${what}ไม่สำเร็จ (HTTP ${res.status}) ${detail.slice(0, 120)}` };
  }

  const payload = await res.json().catch(() => null);
  const text = payload?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') ?? '';
  if (!text.trim()) return { error: `${what}ไม่ได้ — กรุณากรอกเอง` };

  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  try {
    return { data: JSON.parse(cleaned), raw: cleaned.slice(0, 300) };
  } catch {
    return { error: `${what}ได้แต่แปลผลไม่สำเร็จ — กรุณากรอกเอง`, raw: cleaned.slice(0, 300) };
  }
}

/**
 * แปลงคำตอบเป็นค่าที่ใช้ได้
 * โมเดลบางครั้งครอบ JSON ด้วย ```json แม้จะสั่งไม่ให้ทำ จึงต้องเผื่อไว้
 */
function parseResult(text) {
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();

  let data;
  try {
    data = JSON.parse(cleaned);
  } catch {
    return { error: 'อ่านบิลได้แต่แปลผลไม่สำเร็จ — กรุณากรอกข้อมูลเอง', raw: cleaned.slice(0, 300) };
  }

  const amount = toAmount(data.amount);
  return {
    amount,
    date: /^\d{4}-\d{2}-\d{2}$/.test(data.date ?? '') ? data.date : null,
    vendor: typeof data.vendor === 'string' ? data.vendor.slice(0, 255) : null,
    taxInvoiceNo: typeof data.taxInvoiceNo === 'string' ? data.taxInvoiceNo.slice(0, 50) : null,
    confidence: Number.isFinite(Number(data.confidence)) ? Number(data.confidence) : null,
    raw: cleaned.slice(0, 300),
  };
}

/** ยอมรับทั้ง 1234.5 และ "1,234.50" — โมเดลคืนมาทั้งสองแบบ */
function toAmount(value) {
  if (value == null) return null;
  const n = Number(String(value).replace(/[,\s฿]/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}
