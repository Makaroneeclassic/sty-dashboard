/**
 * PATCH /api/companies/:id — บันทึกโปรไฟล์บริษัท
 *
 * ครอบคลุมสามกลุ่ม:
 *   letterhead — ชื่อนิติบุคคล ที่อยู่ เลขผู้เสียภาษี สาขา ผู้มีอำนาจลงนาม
 *   tax        — จดทะเบียน VAT หรือไม่ / อัตรา / ราคารวม VAT แล้วหรือยัง
 *   payroll    — วันตัดรอบ ชั่วโมงทำงาน ตัวคูณ OT ประกันสังคม
 *
 * รับเฉพาะฟิลด์ใน ALLOWED เท่านั้น — กัน mass assignment ที่จะเผลอให้แก้
 * คอลัมน์อย่าง id หรือ createdAt ผ่าน body
 */

import { prisma } from '@/lib/db';
import { authorize, can } from '@/lib/session';
import { isPhotoKey } from '@/lib/photos';
import { buildIssuerSnapshot } from '@/lib/tax';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, notFound, forbidden, readJson, routeError } from '@/lib/json';

const TEXT_FIELDS = [
  'name', 'nameEn', 'code', 'legalName', 'taxId', 'branchName', 'branchCode',
  'addressLine', 'subDistrict', 'district', 'province', 'postalCode',
  'phone', 'email', 'website', 'lineOfficialId', 'authorizedSigner', 'signerPosition',
  'quotationPrefix', 'invoicePrefix', 'receiptPrefix', 'taxInvoicePrefix', 'creditNotePrefix',
  // bankName/bankAccountName/bankAccountNo ไม่อยู่ในนี้แล้ว — จัดการที่ /api/companies/:id/bank-accounts
  // (บัญชีหลักคัดลอกมาที่นี่เอง) ฟอร์มที่ส่งค่าเก่ากลับมาจะได้ไม่ทับบัญชีหลักที่เพิ่งเปลี่ยน
  'quotationTerms', 'paymentNote',
  'colorHex', 'logoKey', 'signatureKey',
];

const BOOL_FIELDS = [
  'vatRegistered', 'priceIncludesVat', 'receiptChargesVat', 'cashReceiptPlain', 'numberUsesBuddhistYear', 'socialSecurityEnabled',
  'lateCheckEnabled', 'geofenceStrict',
];

const NUMBER_FIELDS = [
  'vatRate', 'withholdingRate', 'payrollCutoffDay', 'payDayOfMonth',
  'workHoursPerDay', 'workDaysPerMonth',
  'otMultiplierWorkday', 'otMultiplierHolidayWork', 'otMultiplierHolidayOt',
  'socialSecurityRate', 'socialSecurityMin', 'socialSecurityMax',
  'lateGraceMinutes', 'advanceClearingDays', 'breakMinutes',
  'officeLat', 'officeLng', 'geofenceRadiusM',
];

/** เวลาแบบ HH:mm — ตรวจรูปแบบเองเพราะเก็บเป็นข้อความ ไม่ใช่ชนิดเวลาของฐานข้อมูล */
const TIME_FIELDS = ['workStartTime', 'workEndTime'];


/**
 * อัปเดตข้อมูลบริษัทบนเอกสารที่ออกไปแล้ว
 *
 * เอกสารแต่ละใบเก็บ "สำเนา" ข้อมูลบริษัท ณ วันที่ออก (issuerSnapshot) ไว้ในตัวเอง
 * โดยตั้งใจ — ใบที่ออกไปเมื่อปีที่แล้วต้องพิมพ์ซ้ำแล้วได้หน้าตาเดิม ไม่ใช่เปลี่ยนตาม
 * ที่อยู่ปัจจุบัน นั่นคือเหตุผลที่แก้ข้อมูลบริษัทแล้วเอกสารเก่าไม่ขยับ
 *
 * แต่กรณีที่เกิดจริงบ่อยกว่าคือ "กรอกข้อมูลบริษัทผิดหรือยังไม่ครบตอนตั้งระบบ"
 * แล้วเอกสารทุกใบติดข้อมูลผิดไปด้วย — ซึ่งไม่มีทางแก้เลยถ้าไม่มีปุ่มนี้
 *
 * จึงเป็นการกดสั่งเอง ไม่ใช่ทำให้อัตโนมัติตอนบันทึกข้อมูลบริษัท: การแก้เบอร์โทร
 * ครั้งเดียวไม่ควรไปเขียนทับหัวเอกสารของทั้งปีโดยที่คนแก้ไม่ได้ตั้งใจ
 *
 * ข้ามใบที่ยกเลิกแล้ว — ใบพวกนั้นเป็นหลักฐานว่าเคยออกอะไรไปและถูกยกเลิกเมื่อไร
 * ไม่ควรถูกแก้ย้อนหลังอีก
 *
 * ลายเซ็นจริงที่ผู้บริหารเซ็นไว้ (internalSignature) อยู่คนละคอลัมน์ ไม่ถูกแตะ
 */
async function refreshDocuments({ session, company, preview, request }) {
  const where = { companyId: company.id, deletedAt: null, status: { not: 'cancelled' } };

  if (preview) {
    const [total, byType] = await Promise.all([
      prisma.salesDocument.count({ where }),
      prisma.salesDocument.groupBy({ by: ['docType'], where, _count: { _all: true } }),
    ]);
    return ok({
      preview: true,
      total,
      byType: byType.map((r) => ({ docType: r.docType, count: r._count._all })),
    });
  }

  const snapshot = buildIssuerSnapshot(company);
  /**
   * เอกสารที่เลือกบัญชีรับโอนเองไว้ (lib/company-banks.js) — จำบัญชีนั้นไว้ก่อน แล้วใส่กลับหลังอัปเดตหัว
   * ไม่งั้นการอัปเดตหัวบริษัทจะเปลี่ยนบัญชีบนทุกใบกลับเป็นบัญชีหลัก
   */
  const chosen = await prisma.$queryRaw`
    SELECT id, "issuerSnapshot" AS snap FROM sales_documents
    WHERE "companyId" = ${company.id}::uuid AND "deletedAt" IS NULL AND status <> 'cancelled'
      AND jsonb_exists("issuerSnapshot", 'bankAccountId')`;
  const updated = await prisma.salesDocument.updateMany({ where, data: { issuerSnapshot: snapshot } });
  for (const row of chosen) {
    const s = row.snap ?? {};
    await prisma.salesDocument.update({
      where: { id: row.id },
      data: {
        issuerSnapshot: {
          ...snapshot,
          bankAccountId: s.bankAccountId,
          bankName: s.bankName ?? null,
          bankAccountName: s.bankAccountName ?? null,
          bankAccountNo: s.bankAccountNo ?? null,
          bankBranch: s.bankBranch ?? null,
        },
      },
    });
  }

  await writeAudit({
    session,
    action: 'company.documents.refresh',
    entityType: 'company',
    entityId: company.id,
    after: { documents: updated.count, name: snapshot?.name, taxId: snapshot?.taxId },
    companyId: company.id,
    request,
  });

  return ok({
    updated: updated.count,
    message:
      updated.count > 0
        ? `อัปเดตข้อมูลบริษัทบนเอกสาร ${updated.count.toLocaleString('th-TH')} ใบแล้ว`
        : 'ไม่มีเอกสารที่ต้องอัปเดต',
  });
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'company.profile.edit');
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);
  if (!body) return badRequest('ไม่มีข้อมูลที่จะบันทึก');

  try {
    const company = await prisma.company.findUnique({ where: { id } });
    if (!company) return notFound('ไม่พบบริษัทนี้');

    const crossCompany = session.role === 'owner' || session.role === 'management';
    if (!crossCompany && company.id !== session.companyId) return forbidden();

    if (body.action === 'refreshDocuments') {
      return refreshDocuments({ session, company, preview: body.preview === true, request });
    }

    const data = {};
    for (const key of TEXT_FIELDS) {
      if (!(key in body)) continue;
      /**
       * ช่องที่ยังไม่ได้กรอกต้องเก็บเป็น null ไม่ใช่ข้อความ
       *
       * ฟอร์มส่งค่าทั้งก้อนกลับมารวมช่องที่เป็น null อยู่แล้ว — เดิมเช็คแค่สตริงว่าง
       * ทำให้ String(null) กลายเป็นข้อความ "null" ถูกบันทึกลงคอลัมน์จริง แล้วไปโผล่
       * บนหัวเอกสารว่า "null" โดยไม่มีใครสังเกตจนกว่าจะพิมพ์ใบเสนอราคาออกมา
       */
      const raw = body[key];
      const value = raw == null ? '' : String(raw).trim();
      data[key] = value === '' ? null : value;
    }
    for (const key of BOOL_FIELDS) {
      if (key in body) data[key] = Boolean(body[key]);
    }
    for (const key of NUMBER_FIELDS) {
      if (key in body) {
        const n = body[key] === '' || body[key] == null ? null : Number(body[key]);
        if (n != null && Number.isNaN(n)) return badRequest(`ค่าของ ${key} ไม่ใช่ตัวเลข`);
        data[key] = n;
      }
    }

    /**
     * วันหยุดประจำสัปดาห์ — array ของเลข 0–6 ไม่ซ้ำกัน
     *
     * ตรวจให้แน่นเพราะค่านี้ไปตัดสินว่าพนักงานยื่นลาวันไหนได้ ค่าเพี้ยนหนึ่งตัว
     * แปลว่ามีวันที่ยื่นลาไม่ได้ทั้งบริษัทโดยไม่มีใครรู้ว่าทำไม
     */
    if ('weeklyDaysOff' in body) {
      const raw = Array.isArray(body.weeklyDaysOff) ? body.weeklyDaysOff : [];
      const days = [...new Set(raw.map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
      if (days.length !== new Set(raw.map(Number)).size) {
        return badRequest('วันหยุดประจำสัปดาห์ต้องเป็นเลข 0–6 (0=อาทิตย์)');
      }
      if (days.length === 7) return badRequest('หยุดทั้งเจ็ดวันไม่ได้ — จะไม่มีวันไหนให้ยื่นลาเลย');
      data.weeklyDaysOff = days.sort();
    }

    for (const key of TIME_FIELDS) {
      if (!(key in body)) continue;
      const value = String(body[key] ?? '').trim();
      if (!/^\d{1,2}:\d{2}$/.test(value)) return badRequest('รูปแบบเวลาไม่ถูกต้อง (HH:mm)');
      const [hours, minutes] = value.split(':').map(Number);
      if (hours > 23 || minutes > 59) return badRequest('เวลาไม่ถูกต้อง');
      data[key] = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
    }

    // ชื่อบริษัทลบทิ้งไม่ได้
    if ('name' in data && !data.name) return badRequest('กรุณากรอกชื่อบริษัท');

    /**
     * รหัสบริษัท — ตัวย่อที่โผล่ในวงเล็บท้ายชื่อ และใช้เป็นคำนำหน้ารหัสพนักงาน
     *
     * บังคับเป็นตัวพิมพ์ใหญ่+ตัวเลขเท่านั้น เพราะถูกเอาไปต่อเป็นรหัสพนักงาน
     * (เช่น RUSTY-001) — เว้นวรรคหรืออักขระพิเศษจะทำให้รหัสพนักงานอ่านยากและ
     * ค้นหาไม่เจอ ส่วนตัวพิมพ์เล็ก/ใหญ่ปนกันจะทำให้ดูเหมือนคนละบริษัท
     */
    if ('code' in data) {
      if (!data.code) return badRequest('กรุณากรอกรหัสบริษัท');
      const code = data.code.toUpperCase();
      if (!/^[A-Z0-9]{2,20}$/.test(code)) {
        return badRequest('รหัสบริษัทใช้ได้เฉพาะตัวอักษรอังกฤษและตัวเลข 2–20 ตัว (เช่น RUSTY หรือ RR3000)');
      }
      const taken = await prisma.company.findFirst({
        where: { code, id: { not: id } },
        select: { name: true },
      });
      if (taken) return badRequest(`รหัส ${code} ถูกใช้โดย ${taken.name} อยู่แล้ว`);
      data.code = code;
    }

    // โลโก้และลายเซ็นต้องเป็นรูปที่อัปโหลดเข้ามาในโฟลเดอร์ของบริษัทนี้จริง — ไม่ใช่ key
    // อะไรก็ได้ที่พิมพ์ส่งมาเอง ซึ่งจะกลายเป็นช่องอ่านไฟล์ข้ามบริษัทผ่านหน้าแสดงรูป
    for (const [field, label] of [['logoKey', 'โลโก้'], ['signatureKey', 'ลายเซ็น']]) {
      if (field in data && data[field] && !isPhotoKey(data[field], company.id)) {
        return badRequest(`ไฟล์${label}ไม่ถูกต้อง — กรุณาอัปโหลดรูปใหม่`);
      }
    }

    if (data.lateGraceMinutes != null && (data.lateGraceMinutes < 0 || data.lateGraceMinutes > 240)) {
      return badRequest('เวลาผ่อนผันต้องอยู่ระหว่าง 0–240 นาที');
    }
    if (data.breakMinutes != null && (data.breakMinutes < 0 || data.breakMinutes > 480)) {
      return badRequest('เวลาพักต้องอยู่ระหว่าง 0–480 นาที');
    }
    if (data.geofenceRadiusM != null && data.geofenceRadiusM !== 0 && data.geofenceRadiusM < 50) {
      return badRequest('รัศมีต้องไม่ต่ำกว่า 50 เมตร — GPS ของมือถือคลาดเคลื่อนได้หลายสิบเมตรเป็นปกติ');
    }
    if (data.officeLat != null && (data.officeLat < -90 || data.officeLat > 90)) {
      return badRequest('ละติจูดไม่ถูกต้อง');
    }
    if (data.officeLng != null && (data.officeLng < -180 || data.officeLng > 180)) {
      return badRequest('ลองจิจูดไม่ถูกต้อง');
    }
    // ตั้งรัศมีไว้แต่ไม่มีพิกัด = ตรวจไม่ได้ ต้องบอกตรงนี้ ไม่ใช่ปล่อยให้เงียบแล้วไม่ทำงาน
    if (data.geofenceRadiusM && (data.officeLat ?? company.officeLat) == null) {
      return badRequest('ตั้งรัศมีแล้วต้องระบุพิกัดที่ตั้งสำนักงานด้วย');
    }

    if (data.payrollCutoffDay != null && (data.payrollCutoffDay < 1 || data.payrollCutoffDay > 28)) {
      return badRequest('วันตัดรอบต้องอยู่ระหว่าง 1–28 (เลี่ยงวันที่ 29–31 ที่บางเดือนไม่มี)');
    }
    if (data.vatRate != null && (data.vatRate < 0 || data.vatRate > 30)) {
      return badRequest('อัตรา VAT ไม่ถูกต้อง');
    }

    // ปิด VAT = อัตราต้องเป็น 0 ไม่งั้นเอกสารเก่าที่คัดลอกค่าไปจะสับสน
    if (data.vatRegistered === false) data.vatRate = 0;
    if (data.vatRegistered === true && (data.vatRate == null || data.vatRate === 0)) data.vatRate = 7;

    const updated = await prisma.company.update({ where: { id }, data });

    await writeAudit({
      session,
      action: 'company.profile.update',
      entityType: 'company',
      entityId: id,
      before: { vatRegistered: company.vatRegistered, vatRate: Number(company.vatRate) },
      after: { vatRegistered: updated.vatRegistered, vatRate: Number(updated.vatRate) },
      companyId: id,
      request,
    });

    return ok({ company: updated });
  } catch (err) {
    return routeError('[api/companies/:id PATCH]', err);
  }
}
