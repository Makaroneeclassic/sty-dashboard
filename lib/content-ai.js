/**
 * AI คอนเทนต์ TikTok — กวาดเทรนด์ล่าสุดด้วย Gemini + Google Search แล้ววางแผนคอนเทนต์ให้ธุรกิจ
 *
 * ทำงาน 2 ขั้น (แยกกันเพราะการค้นเว็บกับการบังคับ JSON ร่วมกันไม่เสถียร):
 *   1) scanTrends  — searchGrounded: เทรนด์/มีม/เทศกาล/แฮชแท็ก TikTok ไทยช่วง 7 วัน + แหล่งอ้างอิง
 *   2) planContent — completeJson: เทรนด์ × ข้อมูลธุรกิจ → ไอเดียพร้อมถ่าย (JSON ตาม planSchema)
 *
 * การสั่งรัน/เข้าคิว/ส่ง Telegram อยู่ที่ lib/content-queue.js — ไฟล์นี้มีแค่สองขั้นของ AI
 *
 * เทรนด์มาจากผลค้น Google ที่ Gemini สรุป ไม่ใช่ข้อมูลจาก TikTok โดยตรง — หน้าจอบอกผู้ใช้ให้
 * เปิดดู TikTok Creative Center ประกอบก่อนถ่ายจริง
 */

import { completeJson, searchGrounded } from './ai/providers.js';
import { BUSINESS_LINES } from './business-line.js';
import { DEFAULT_CONTENT_TYPES, URGENCY, allContentTypes } from './content-ai-shared.js';

const SEARCH_MODEL = 'gemini-flash-latest';

function thaiDate(d = new Date()) {
  return d.toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
}

function profileText(p) {
  const a = p.audience ?? {};
  return [
    `ชื่อธุรกิจ: ${p.businessName || '-'}`,
    `สายธุรกิจ: ${p.businessLineName || (p.businessLine && BUSINESS_LINES[p.businessLine]?.label) || '-'}`,
    `ประเภทธุรกิจ: ${p.businessType || '-'}`,
    `สินค้า/บริการ: ${p.products || '-'}`,
    `จุดเด่น (USP): ${p.usp || '-'}`,
    `กลุ่มเป้าหมาย: อายุ ${a.ageRange || '-'}, เพศ ${a.gender || '-'}, พื้นที่ ${a.location || '-'}`,
    `ความสนใจของกลุ่มเป้าหมาย: ${a.interests || '-'}`,
    `ปัญหา/ความต้องการของกลุ่มเป้าหมาย: ${a.painPoints || '-'}`,
    `โทนแบรนด์: ${p.tone || '-'}`,
    `คำต้องห้าม: ${p.bannedWords || '-'}`,
  ].join('\n');
}

// ---------- ขั้นที่ 1: กวาดเทรนด์ ----------
export async function scanTrends(profile) {
  const prompt = `วันนี้คือ ${thaiDate()}
คุณคือนักวิเคราะห์เทรนด์ TikTok ประเทศไทย ใช้ Google Search ค้นหาข้อมูลล่าสุด (ภายใน 7 วันที่ผ่านมาเป็นหลัก) แล้วสรุป:

1. เทรนด์/ชาเลนจ์/มีม/เสียงเพลงที่กำลังฮิตบน TikTok ไทยตอนนี้ (5-8 อย่าง) — บอกว่าคืออะไร รูปแบบคลิปเป็นแบบไหน
2. ประเด็นข่าว เทศกาล วันสำคัญ หรือกระแสสังคมช่วงนี้และในอีก 7 วันข้างหน้า ที่ธุรกิจนำมาเกาะกระแสได้
3. เทรนด์หรือหัวข้อที่คนกำลังพูดถึงในหมวดธุรกิจนี้โดยเฉพาะ
4. แฮชแท็กที่กำลังได้รับความนิยมที่เกี่ยวข้อง

ข้อมูลธุรกิจ:
${profileText(profile)}

ระบุให้ชัดว่าข้อมูลไหนยืนยันได้จากแหล่งที่ค้นเจอ และอะไรเป็นการคาดการณ์ ห้ามแต่งเทรนด์ขึ้นมาเอง`;
  return searchGrounded({ model: SEARCH_MODEL, prompt });
}

// ---------- ขั้นที่ 2: สรุปเป็นคอนเทนต์ที่ควรทำ ----------
const str = { type: 'string' };
/** content_type จำกัดให้อยู่ในประเภทที่หัวข้อนี้เลือก (รวมประเภทที่เพิ่มเอง) */
const planSchema = (typeKeys) => ({
  type: 'object',
  properties: {
    trend_summary: { type: 'string', description: 'สรุปภาพรวมเทรนด์วันนี้ 2-3 ประโยค' },
    trends: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: str,
          what_it_is: str,
          fit_for_business: { type: 'string', description: 'ธุรกิจนี้ใช้เทรนด์นี้ได้อย่างไร' },
          urgency: { type: 'string', enum: URGENCY },
        },
        required: ['name', 'what_it_is', 'fit_for_business', 'urgency'],
      },
    },
    ideas: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          priority: { type: 'integer', description: '1 = ควรทำก่อนสุด' },
          content_type: { type: 'string', enum: typeKeys },
          title: str,
          trend_used: { type: 'string', description: "เทรนด์ที่ใช้ หรือ 'ไม่อิงเทรนด์'" },
          hook: { type: 'string', description: 'ประโยค/ภาพเปิดคลิป 3 วินาทีแรก' },
          scenes: { type: 'array', items: str, description: 'ลำดับช็อต' },
          on_screen_text: str,
          caption: str,
          hashtags: { type: 'array', items: str },
          cta: str,
          length_sec: { type: 'integer' },
          best_post_time: str,
          why: { type: 'string', description: 'เหตุผลที่ควรทำคลิปนี้วันนี้' },
        },
        required: ['priority', 'content_type', 'title', 'trend_used', 'hook', 'scenes', 'caption', 'hashtags', 'cta', 'why'],
      },
    },
    tip_of_day: str,
  },
  required: ['trend_summary', 'trends', 'ideas', 'tip_of_day'],
});

export async function planContent(profile, trends) {
  const all = allContentTypes(profile.customContentTypes);
  let keys = (Array.isArray(profile.contentTypes) ? profile.contentTypes : []).filter((k) => all[k]);
  if (!keys.length) keys = DEFAULT_CONTENT_TYPES;
  const types = keys.map((k) => `- ${k}: ${all[k].label}${all[k].hint ? ` (${all[k].hint})` : ''}`).join('\n');
  const n = Math.min(Math.max(Number(profile.ideasPerDay) || 5, 1), 10);

  const prompt = `วันนี้คือ ${thaiDate()}
คุณคือนักวางกลยุทธ์คอนเทนต์ TikTok สำหรับธุรกิจไทย

ข้อมูลธุรกิจ:
${profileText(profile)}

ประเภทคอนเทนต์ที่ต้องการ (กระจายให้ครบทุกประเภทที่เลือก):
${types}

ผลการกวาดเทรนด์ล่าสุด:
"""
${trends.text}
"""

งานของคุณ:
1. เลือกเทรนด์ที่ธุรกิจนี้ใช้ได้จริง (ตัดเทรนด์ที่ไม่เข้ากับแบรนด์ทิ้ง)
2. เสนอไอเดียคอนเทนต์ ${n} ชิ้น เรียงตามลำดับความสำคัญ
3. ทุกไอเดียต้องพร้อมถ่ายทันที: Hook ชัดใน 3 วินาที, ลำดับช็อต, ข้อความบนจอ, แคปชัน, แฮชแท็ก, CTA
4. ใช้ภาษาที่คนไทยพูดจริง ตามโทนแบรนด์ ห้ามใช้คำต้องห้าม
5. ห้ามอ้างสรรพคุณเกินจริงหรือผิดกฎหมายโฆษณา`;

  const res = await completeJson({ prompt, schema: planSchema(keys), signal: AbortSignal.timeout(240_000) });
  if (res.error) return res;
  const plan = res.data;
  plan.ideas = (plan.ideas ?? []).filter((i) => i && i.title).sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99));
  return { plan, model: res.model };
}

export function snapshot(p) {
  return {
    businessName: p.businessName,
    businessLine: p.businessLine,
    businessLineName: p.businessLineName,
    businessType: p.businessType,
    products: p.products,
    usp: p.usp,
    audience: p.audience,
    contentTypes: p.contentTypes,
    customContentTypes: p.customContentTypes,
    tone: p.tone,
    ideasPerDay: p.ideasPerDay,
    bannedWords: p.bannedWords,
  };
}
