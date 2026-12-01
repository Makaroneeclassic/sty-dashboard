/**
 * Business registry — จุดต่อขยายสำหรับธุรกิจใหม่
 *
 * ปัญหาที่แก้: ทุกครั้งที่เปิดธุรกิจใหม่ ปฏิทิน แดชบอร์ด และหน้าสรุปมักต้องถูกแก้
 * ทีละจุดจนโครงสร้างพัง registry ตัวนี้กลับด้านความสัมพันธ์ — หน้าจอถามจาก
 * registry ตัวเดียว ส่วนธุรกิจแต่ละตัวประกาศตัวเองผ่าน adapter
 *
 * เพิ่มธุรกิจใหม่:
 *   1. เพิ่มแถวใน business_lines (slug, name, kind, integration, adapter, colorHex)
 *   2. ถ้าเก็บข้อมูลในระบบนี้เอง — จบแค่นั้น ใช้ adapter "internal" กับตาราง business_jobs
 *      ถ้ามีระบบเดิมอยู่แล้ว — เพิ่มไฟล์ใน lib/business/adapters/ ที่ export ตาม
 *      สัญญาด้านล่าง แล้วอ้างชื่อไฟล์ในคอลัมน์ adapter
 *
 * ไม่ต้องแก้ปฏิทิน ไม่ต้องแก้แดชบอร์ด ไม่ต้อง migrate schema
 *
 * สัญญาของ adapter (ทุกฟังก์ชันไม่บังคับ ยกเว้น fetchJobs):
 *   fetchJobs({ line, from, to, limit }) -> Promise<Job[]>
 *   fetchKpi({ line })                   -> Promise<{label, value, sub}[] | null>
 *   health({ line })                     -> Promise<{ok, error?, latencyMs?}>
 *
 * รูปแบบ Job ที่ทุก adapter ต้องคืน (normalised):
 *   { id, lineSlug, title, subtitle?, customerName?, startAt, endAt?,
 *     status?, amount?, location?, colorHex?, href? }
 */

import { cache } from 'react';
import { prisma } from '../db.js';
import internalAdapter from './adapters/internal.js';
import venueAdapter from './adapters/venue.js';
import vanAdapter from './adapters/van.js';
import cateringAdapter from './adapters/catering.js';
import filmAdapter from './adapters/film.js';

/** ชื่อ adapter -> โมดูล */
const ADAPTERS = {
  internal: internalAdapter,
  venue: venueAdapter,
  van: vanAdapter,
  catering: cateringAdapter,
  film: filmAdapter,
};

/**
 * สายธุรกิจที่เปิดใช้งานของบริษัทนี้
 *
 * ห่อด้วย cache() ของ React เพราะหน้าแรกเรียกตัวนี้ซ้ำ 4 ครั้งในการวาดครั้งเดียว
 * (ผ่าน fetchAllKpi · calendarFiltersFor · fetchAllJobs · businessFinancials)
 * ทั้งที่คำตอบเหมือนกันทุกครั้ง — cache() ยุบให้เหลือครั้งเดียวต่อการวาดหนึ่งรอบ
 * และล้างตัวเองเมื่อจบคำขอ จึงไม่มีปัญหาข้อมูลเก่าค้างข้ามผู้ใช้
 *
 * ต้องรับพารามิเตอร์เป็นค่าที่เทียบเท่ากันได้ — cache() เทียบด้วย === ทีละตัว
 * อาร์เรย์ใหม่ทุกครั้งจะไม่ถูกนับว่าเหมือนกัน จึงแปลงเป็นสตริงก่อนเข้า cache
 */
const linesByKey = cache(async (key, activeOnly) => {
  const companyIds = key ? key.split(',') : null;
  const where = { ...(activeOnly ? { isActive: true } : {}) };
  if (companyIds?.length) where.companyId = { in: companyIds };

  return prisma.businessLine.findMany({ where, orderBy: { sortOrder: 'asc' } });
});

export async function listBusinessLines(companyIds, { activeOnly = true } = {}) {
  const key = Array.isArray(companyIds)
    ? [...companyIds].sort().join(',')
    : typeof companyIds === 'string'
      ? companyIds
      : '';
  return linesByKey(key, activeOnly);
}

function adapterFor(line) {
  // ไม่ระบุ adapter = ธุรกิจที่เก็บงานในตาราง business_jobs ของระบบนี้
  return ADAPTERS[line.adapter ?? 'internal'] ?? ADAPTERS.internal;
}

/**
 * งานของทุกสายธุรกิจในช่วงเวลาที่กำหนด — ปฏิทินหน้าแรกเรียกฟังก์ชันนี้ตัวเดียว
 *
 * แต่ละ adapter ถูกเรียกแยกกันและถูกกันไม่ให้ล้มข้ามกัน: ธุรกิจหนึ่งเชื่อมต่อ
 * ไม่ได้ ปฏิทินยังขึ้นครบทุกธุรกิจที่เหลือ
 */
export async function fetchAllJobs({ companyIds, from, to, limit = 200, onlyCalendar = true }) {
  const lines = await listBusinessLines(companyIds);
  const active = onlyCalendar ? lines.filter((l) => l.showOnCalendar) : lines;

  const results = await Promise.all(
    active.map(async (line) => {
      try {
        const adapter = adapterFor(line);
        /**
         * ส่ง companyIds ของ "ผู้ดู" ให้ adapter ด้วย ไม่ใช่แค่ line
         *
         * งานของสายธุรกิจหนึ่งอาจถูกเปิดในนามหลายนิติบุคคลในเครือ — ทริปรถตู้อยู่ใน
         * นามบริษัทที่ออกใบให้ลูกค้า ไม่ใช่บริษัทที่จดสายธุรกิจไว้ ถ้า adapter ดูแค่
         * line.companyId งานที่เปิดในนามอีกบริษัทจะหายไปจากปฏิทินและหน้าแรก
         * (undefined = ผู้ดูเห็นได้ทุกบริษัท)
         */
        const jobs = await adapter.fetchJobs({ line, companyIds, from, to, limit });
        return (jobs ?? []).map((j) => ({
          colorHex: line.colorHex,
          lineSlug: line.slug,
          lineName: line.name,
          ...j,
        }));
      } catch (err) {
        console.warn(`[business] ${line.slug} fetchJobs failed:`, err?.message);
        return [];
      }
    })
  );

  return results.flat();
}

/** การ์ด KPI ของทุกสายธุรกิจ สำหรับแดชบอร์ดและหน้าสรุป */
export async function fetchAllKpi({ companyIds }) {
  const lines = (await listBusinessLines(companyIds)).filter((l) => l.showOnDashboard);

  return Promise.all(
    lines.map(async (line) => {
      const adapter = adapterFor(line);
      try {
        const [metrics, health] = await Promise.all([
          adapter.fetchKpi ? adapter.fetchKpi({ line, companyIds }) : null,
          adapter.health ? adapter.health({ line }) : { ok: true },
        ]);
        return { line, metrics: metrics ?? [], health };
      } catch (err) {
        return { line, metrics: [], health: { ok: false, error: err?.message } };
      }
    })
  );
}

/** ตัวกรองบนปฏิทิน สร้างจากสายธุรกิจที่เปิดใช้ ไม่ได้ hard-code ชื่อธุรกิจ */
export async function calendarFiltersFor(companyIds) {
  const lines = (await listBusinessLines(companyIds)).filter((l) => l.showOnCalendar);
  return lines.map((l) => ({ kind: `biz:${l.slug}`, label: shortName(l.name), color: l.colorHex }));
}

/** "หม้อโปรด (ขายอาหารปิ่นโตออนไลน์)" -> "หม้อโปรด" */
function shortName(name) {
  return String(name).replace(/\s*\(.*\)\s*$/, '').trim();
}
