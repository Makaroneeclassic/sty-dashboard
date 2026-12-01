/**
 * ตัวกรองบริษัทของหน้ารายการ (ฝั่งเซิร์ฟเวอร์)
 *
 * คู่กับ components/CompanyFilter.js — ตัวนี้ตัดสินว่า "ผู้ใช้คนนี้เลือกบริษัทได้ไหม
 * และเลือกอันไหนอยู่" ส่วนคอมโพเนนต์แค่วาดช่องเลือก
 *
 * เลือกได้เฉพาะคนที่สิทธิ์ระดับ all (เจ้าของ/ผู้บริหาร) — คนอื่นถูก scope พาไป
 * บริษัทตัวเองอยู่แล้ว การรับค่า ?company= จากคนกลุ่มนั้นจึงไม่มีผล และถึงจะแก้ URL
 * เองก็ไม่ทำให้เห็นข้อมูลข้ามบริษัท เพราะ where ของหน้ายังมี scope เดิมคุมอยู่
 */

import { cache } from 'react';
import { cookies } from 'next/headers';
import { prisma } from './db';
import { companyScope, ownerScope, employeeScope } from './session';
import { scopeOf } from './rbac';
import { isUuid } from './json';
import { COMPANY_VIEW_COOKIE } from './company-view';

/**
 * @param {object} session
 * @param {string} permission สิทธิ์ที่หน้านั้นใช้ เช่น 'expense.view'
 * @param {object} params ค่าจาก searchParams ที่ await แล้ว
 * @returns {{companies: Array, companyId: string|null, where: object}}
 */
export async function resolveCompanyFilter(session, permission, params) {
  if (scopeOf(session, permission) !== 'all') {
    return { companies: [], companyId: null, where: {} };
  }

  const companies = await listSelectableCompanies();

  /**
   * ?company= ของหน้าชนะคุกกี้เสมอ — ลิงก์ที่ส่งต่อกันต้องหมายถึงสิ่งเดิมเมื่อเปิดซ้ำ
   * ไม่มี query จึงถอยมาอ่านบริษัทที่เลือกไว้จากแถบบน (lib/company-view.js) ขอบเขต
   * ที่เลือกจึงติดไปทุกหน้า ไม่ใช่หลุดกลับเป็นยอดรวมทุกครั้งที่กดเมนู
   *
   * ต้องเป็น uuid ที่มีอยู่จริง — ค่าที่พิมพ์มั่วใน URL หรือคุกกี้ค้างของบริษัทที่ถูก
   * ปิดไปแล้วต้องกลายเป็น "ทุกบริษัท" ไม่ใช่ทำให้ทั้งหน้าพังหรือคืนรายการว่างเฉย ๆ
   */
  const raw = params?.company ?? (await cookieCompanyId());
  const companyId = isUuid(raw ?? '') && companies.some((c) => c.id === raw) ? raw : null;

  return { companies, companyId, where: companyId ? { companyId } : {} };
}

/**
 * ขอบเขตบริษัทสำหรับหน้าที่ไม่ได้รับ searchParams (หน้าแรก รายงานการเงิน)
 *
 * คืนรูปเดียวกับ resolveCompanyFilter เพื่อให้หน้าใช้ `filter.where` ได้เหมือนกันหมด
 * — แยกเป็นสองฟังก์ชันเพราะหน้ากลุ่มนี้ไม่มี ?company= ของตัวเอง ตัวเลือกบนแถบบน
 * เป็นแหล่งเดียวที่บอกขอบเขต
 */
export async function currentCompanyView(session, permission = 'dashboard.view') {
  if (scopeOf(session, permission) !== 'all') {
    return { companies: [], companyId: null, where: { companyId: session.companyId } };
  }

  const companies = await listSelectableCompanies();
  const raw = await cookieCompanyId();
  const companyId = isUuid(raw ?? '') && companies.some((c) => c.id === raw) ? raw : null;

  return { companies, companyId, where: companyId ? { companyId } : {} };
}

/**
 * บริษัทที่ยังเปิดใช้งาน เรียงตามรหัส — ชุดเดียวกันทั้งช่องเลือกในหน้าและบนแถบบน
 *
 * ห่อ cache() เพราะการวาดหน้าหนึ่งรอบถามซ้ำหลายครั้ง (เลเยาต์ถามเพื่อวาดตัวเลือก
 * แล้วตัวหน้าถามอีกเพื่อหาขอบเขต) — cache() ยุบให้เหลือ query เดียวต่อหนึ่งรอบ
 */
const listSelectableCompanies = cache(async () =>
  prisma.company.findMany({
    where: { isActive: true },
    select: { id: true, name: true, code: true },
    orderBy: { code: 'asc' },
  })
);

/**
 * id ของบริษัทที่เลือกไว้บนแถบบนสุด หรือ null เมื่อดูทั้งเครือ
 *
 * คืน null ให้คนที่สิทธิ์ไม่ใช่ระดับ all ด้วย — ค่านี้ได้แค่ทำให้เห็น "แคบลง"
 * เท่านั้น การตั้งคุกกี้เองจึงไม่เคยทำให้ใครเห็นข้ามบริษัท
 */
export async function viewingCompanyId(session, permission = 'dashboard.view') {
  if (scopeOf(session, permission) !== 'all') return null;
  const raw = await cookieCompanyId();
  if (!isUuid(raw ?? '')) return null;
  const companies = await listSelectableCompanies();
  return companies.some((c) => c.id === raw) ? raw : null;
}

/**
 * ซ้อนบริษัทที่เลือกลงบน where ที่หน้านั้นใช้อยู่ — ตัวเชื่อมสำหรับทุกหน้ารายการ
 *
 *   const scope = await applyCompanyView(session, 'leave.view', ownerScope(session, 'leave.view'));
 *
 * ปลอดภัยกับทั้ง companyScope และ ownerScope เพราะทั้งคู่คืน `{}` (ไม่จำกัดบริษัท)
 * เมื่อสิทธิ์เป็นระดับ all ซึ่งเป็นกรณีเดียวที่ viewingCompanyId คืนค่าที่ไม่ใช่ null
 * — ขอบเขตของ 'own'/'self' จึงไม่มีทางถูกเขียนทับให้กว้างขึ้น
 *
 * ต้องใช้สิทธิ์ตัวเดียวกับที่หน้านั้นใช้ตัดสินขอบเขต ไม่ใช่ 'dashboard.view' ลอย ๆ
 * — คนที่เห็นใบลาได้ทุกบริษัทแต่เห็นเงินเดือนแค่บริษัทตัวเองมีจริง
 */
export async function applyCompanyView(session, permission, base = {}) {
  const id = await viewingCompanyId(session, permission);
  return id ? { ...base, companyId: id } : base;
}

/**
 * รูปแบบ companyIds ที่ adapter ของสายธุรกิจรับ (lib/business/*, van, catering)
 * undefined = ทุกบริษัทที่มองเห็นได้ ไม่ใช่ "ไม่เห็นอะไรเลย"
 */
export async function viewingCompanyIds(session, permission, fallback) {
  const id = await viewingCompanyId(session, permission);
  if (id) return [id];
  return fallback;
}

/** บริษัทที่เลือกไว้จากแถบบน — อ่านไม่ได้ก็ถือว่าไม่ได้เลือก ไม่ใช่ทำให้หน้าพัง */
async function cookieCompanyId() {
  try {
    const store = await cookies();
    const raw = store.get(COMPANY_VIEW_COOKIE)?.value;
    return raw ? decodeURIComponent(raw) : null;
  } catch {
    return null;
  }
}

/**
 * companyScope + บริษัทที่เลือกบนแถบบนสุด ในคราวเดียว — สำหรับ "หน้ารายการ" และ GET
 *
 *   const scope = await viewScope(session, 'catering.view');
 *
 * ใช้เฉพาะกับ query ที่ดึง "รายการ" ห้ามใช้กับ handler ที่แก้/ลบแถวตาม id
 * ({ id, ...companyScope(...) }) — ที่นั่น scope ทำหน้าที่เป็นด่านตรวจว่าแถวนั้น
 * เป็นของบริษัทที่มีสิทธิ์จริงไหม การเอาตัวเลือก "กำลังดูอยู่" ไปแคบเพิ่มจะทำให้
 * การลบของจริงที่มีสิทธิ์กลายเป็น 404 เฉย ๆ เพราะผู้ใช้เผลอเลือกบริษัทอื่นค้างไว้
 */
export async function viewScope(session, permission = 'dashboard.view') {
  return applyCompanyView(session, permission, companyScope(session, permission));
}

/** คู่ของ viewScope สำหรับโมดูลที่ขอบเขตผูกกับเจ้าของแถว (ใบลา เบิกเงิน โอที) */
export async function viewOwnerScope(session, permission, ownerField = 'employeeId') {
  return applyCompanyView(session, permission, ownerScope(session, permission, ownerField));
}

/** คู่ของ viewScope สำหรับ query ที่ยิงตรงไปตารางพนักงาน (ค้นหา, รายชื่อ) */
export async function viewEmployeeScope(session, permission = 'employee.view') {
  return applyCompanyView(session, permission, employeeScope(session, permission));
}

/**
 * ขอบเขตการมองเห็น + เอกสารที่ตัวเองเป็นเจ้าของเสมอ
 *
 * ใบเบิก · เงินทดรอง · ใบขอซื้อ ขอในนามบริษัทอื่นในเครือได้ — ใบเหล่านั้นอยู่นอกขอบเขต
 * "บริษัทตัวเอง" ของผู้ขอ ถ้าไม่ OR ใบของตัวเองเข้าไป คนขอจะส่งใบแล้วมองไม่เห็นใบตัวเอง
 *
 * @param {object} scopeWhere where ตามสิทธิ์ ({} = เห็นทั้งหมดอยู่แล้ว)
 * @param {string} ownerField ชื่อคอลัมน์เจ้าของ (employeeId · requesterId)
 */
export function withOwnRecords(scopeWhere, session, ownerField = 'employeeId') {
  if (!session?.employeeId || Object.keys(scopeWhere ?? {}).length === 0) return scopeWhere ?? {};
  return { OR: [scopeWhere, { [ownerField]: session.employeeId }] };
}
