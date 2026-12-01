/**
 * ที่เก็บผลวิเคราะห์ครั้งล่าสุดของหน้า /insights
 *
 * หน้าไม่เรียกโมเดลตอนเปิด (ผู้ใช้เลือกไว้ว่า "รันเฉพาะเมื่อกดปุ่ม") จึงต้องมีที่
 * เก็บผลไว้ให้แสดงทันทีตั้งแต่เฟรมแรก
 *
 * **ความล้มเหลวของการเก็บต้องไม่ทำให้การวิเคราะห์ล้มเหลว** ผู้ใช้จ่ายค่าเรียกโมเดล
 * ไปแล้วและได้คำตอบมาแล้ว การเขียนแคชไม่สำเร็จ (ตารางยังไม่ได้ push · ฐานข้อมูลตัด
 * การเชื่อมต่อชั่วคราว) ไม่ใช่เหตุให้ทิ้งคำตอบนั้น — จึงกลืน error แล้ว log ไว้
 * ทุกฟังก์ชันในไฟล์นี้
 */

import { createHash } from 'node:crypto';
import { prisma } from '../db.js';

/**
 * คีย์ของผลหนึ่งชุด — รวมทุกอย่างที่ทำให้ผลต่างกัน
 *
 * `all` แทนการดูทั้งเครือ (ไม่ใช่ค่าว่าง) เพื่อให้คีย์อ่านออกเวลาดีบั๊ก และกัน
 * การชนกันระหว่าง "ทั้งเครือ" กับ companyId ที่เป็นค่าว่างด้วยความผิดพลาด
 */
export function insightCacheKey({ scope, companyId, months, end, businessSlug }) {
  // ช่วงที่จบเดือนปัจจุบันใช้คีย์รูปเดิม ผลที่เก็บไว้ก่อนมีตัวเลือกเดือนจึงยังเปิดเจอ
  const span = end ? `${months}@${end}` : String(months);
  return [scope, companyId ?? 'all', span, businessSlug ?? '-'].join(':');
}

/**
 * ลายนิ้วมือของชุดตัวเลขที่ส่งเข้าโมเดล
 *
 * hash ของ prompt ทั้งก้อน — prompt ประกอบจากตัวเลขในฐานข้อมูลล้วน ตัวเลขเปลี่ยน
 * แม้บาทเดียว hash ก็เปลี่ยน หน้าจอจึงบอกได้ว่าผลที่เก็บไว้ยังตรงกับข้อมูลวันนี้ไหม
 */
export function insightDigest(report) {
  return createHash('sha256').update(String(report ?? '')).digest('hex').slice(0, 32);
}

/** ผลที่เก็บไว้ของคีย์นี้ — null ทั้งเมื่อไม่มีและเมื่ออ่านไม่ได้ */
export async function readInsight(cacheKey) {
  try {
    return await prisma.aiInsight.findUnique({ where: { cacheKey } });
  } catch (err) {
    console.warn('[insights] อ่านผลที่เก็บไว้ไม่สำเร็จ:', err?.message);
    return null;
  }
}

/**
 * เขียนผลล่าสุดทับของเดิมในคีย์เดียวกัน
 *
 * ไม่เก็บประวัติ — เก็บเฉพาะครั้งล่าสุดต่อหนึ่งมุมมอง เพราะสิ่งที่ผู้บริหารต้องการ
 * คือ "สถานะตอนนี้" ไม่ใช่คลังรายงานเก่าที่ไม่มีใครย้อนอ่าน (audit log บันทึกไว้
 * แล้วว่าใครกดวิเคราะห์เมื่อไร)
 */
export async function writeInsight({ cacheKey, scope, companyId, userId, params, result, model, inputDigest }) {
  const data = {
    scope,
    companyId: companyId ?? null,
    userId: userId ?? null,
    params,
    result,
    model,
    inputDigest,
    generatedAt: new Date(),
  };

  try {
    return await prisma.aiInsight.upsert({
      where: { cacheKey },
      create: { cacheKey, ...data },
      update: data,
    });
  } catch (err) {
    console.warn('[insights] เก็บผลวิเคราะห์ไม่สำเร็จ:', err?.message);
    return null;
  }
}
