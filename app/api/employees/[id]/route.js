/**
 * GET   /api/employees/:id — ข้อมูลพนักงานพร้อมเอกสารส่วนตัว
 * PATCH /api/employees/:id — แก้ไขข้อมูลส่วนตัว
 *
 * ขอบเขตการเห็น/แก้:
 *   พนักงาน  — ดูและแก้ข้อมูลส่วนตัวของตัวเองได้ แต่แก้เงินเดือน/ตำแหน่งไม่ได้
 *   แอดมิน+  — แก้ได้ทั้งหมดภายในบริษัทตน
 *
 * เลขบัตรประชาชน เลขประกันสังคม และเลขบัญชีธนาคาร ถูกเข้ารหัส AES-256-GCM
 * ก่อนบันทึก และคืนกลับเป็นค่าที่ปิดบังบางส่วนเสมอ (PDPA) — ค่าเต็มไม่เคยออกจาก
 * เซิร์ฟเวอร์หลังบันทึกแล้ว
 */

import { prisma } from '@/lib/db';
import { authorize, can, canReachEmployee } from '@/lib/session';
import { encrypt, decrypt, maskTail } from '@/lib/crypto';
import { isPhotoKey } from '@/lib/photos';
import { deleteObject } from '@/lib/storage';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, notFound, forbidden, readJson, routeError } from '@/lib/json';

/** ฟิลด์ที่เจ้าตัวแก้เองได้ */
const SELF_EDITABLE = [
  'nickname', 'titleTh', 'firstNameEn', 'lastNameEn', 'gender', 'nationality', 'religion',
  'maritalStatus', 'bloodType', 'phone', 'personalEmail', 'lineId',
  'addressLine', 'subDistrict', 'district', 'province', 'postalCode', 'currentAddress',
  'emergencyName', 'emergencyRelation', 'emergencyPhone',
  'educationLevel', 'educationMajor', 'educationInstitute',
];

/** ฟิลด์ที่ต้องมีสิทธิ์ employee.manage */
const ADMIN_ONLY = [
  'firstName', 'lastName', 'employeeCode', 'position', 'departmentId', 'employmentType',
  'baseSalary', 'allowanceRate', 'otFlatEnabled', 'otFlatRate', 'socialSecurityExempt', 'attendanceExempt',
  'bankName', 'note', 'isActive',
];

const DATE_FIELDS = ['birthDate', 'hireDate', 'probationEndDate', 'resignDate'];
/** เข้ารหัสก่อนบันทึกเสมอ */
const ENCRYPTED_FIELDS = ['nationalId', 'bankAccount', 'socialSecurityNo', 'taxpayerId'];

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'employee.personal.view');
  if (response) return response;

  const { id } = await params;
  try {
    const employee = await prisma.employee.findUnique({
      where: { id },
      include: {
        department: { select: { id: true, name: true } },
        user: { select: { email: true, username: true, role: true, status: true } },
        documents: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' } },
      },
    });
    if (!employee) return notFound('ไม่พบข้อมูลพนักงาน');
    if (!canAccess(session, employee)) return forbidden();

    return ok({ employee: maskSensitive(employee) });
  } catch (err) {
    return routeError('[api/employees/:id GET]', err);
  }
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'employee.personal.edit');
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);
  if (!body) return badRequest('ไม่มีข้อมูลที่จะบันทึก');

  try {
    const employee = await prisma.employee.findUnique({ where: { id } });
    if (!employee) return notFound('ไม่พบข้อมูลพนักงาน');
    if (!canAccess(session, employee)) return forbidden();

    const isAdmin = can(session, 'employee.manage');
    const isSelf = session.employeeId === employee.id;
    if (!isAdmin && !isSelf) return forbidden();

    const data = {};

    for (const key of SELF_EDITABLE) {
      if (key in body) data[key] = body[key] === '' ? null : String(body[key]).trim();
    }

    if (isAdmin) {
      for (const key of ADMIN_ONLY) {
        if (!(key in body)) continue;
        if (key === 'baseSalary' || key === 'allowanceRate' || key === 'otFlatRate') {
          // เว้นว่าง = ไม่ได้ตั้งไว้ (null) ไม่ใช่ศูนย์ — ศูนย์แปลว่า "ตั้งใจให้ไม่ได้เบี้ยเลี้ยง"
          data[key] = body[key] === '' || body[key] == null ? null : Number(body[key]);
        } else if (key === 'isActive' || key === 'otFlatEnabled' || key === 'socialSecurityExempt' || key === 'attendanceExempt') {
          data[key] = Boolean(body[key]);
        } else {
          data[key] = body[key] === '' ? null : String(body[key]).trim();
        }
      }
      for (const key of DATE_FIELDS) {
        if (key in body) {
          data[key] = body[key] ? new Date(`${body[key]}T00:00:00.000Z`) : null;
        }
      }
    } else if ('birthDate' in body) {
      // วันเกิดเป็นข้อมูลส่วนตัว เจ้าตัวแก้เองได้
      data.birthDate = body.birthDate ? new Date(`${body.birthDate}T00:00:00.000Z`) : null;
    }

    // รูปพนักงาน: เจ้าตัวเปลี่ยนรูปตัวเองได้ ไม่ต้องรอฝ่ายบุคคล
    // รับเฉพาะ key ที่อยู่ใต้ prefix รูปของบริษัทผู้เรียก — ค่านี้มาจากฝั่งหน้าเว็บ
    let oldPhotoKey = null;
    if ('photoKey' in body) {
      const next = body.photoKey;
      if (!next) {
        data.photoKey = null;
        oldPhotoKey = employee.photoKey;
      } else if (isPhotoKey(next, session.companyId)) {
        data.photoKey = next;
        oldPhotoKey = employee.photoKey !== next ? employee.photoKey : null;
      } else {
        return badRequest('รูปที่ส่งมาไม่ถูกต้อง');
      }
    }

    // ฟิลด์อ่อนไหว: ค่าที่ปิดบังไว้ (ขึ้นต้นด้วย •) แปลว่าไม่ได้แก้ — ข้ามไป
    for (const key of ENCRYPTED_FIELDS) {
      if (!(key in body)) continue;
      const raw = body[key];
      if (raw === '' || raw == null) {
        data[key] = null;
      } else if (!String(raw).startsWith('•')) {
        data[key] = encrypt(String(raw).trim());
      }
    }

    const updated = await prisma.employee.update({
      where: { id },
      data,
      include: {
        department: { select: { id: true, name: true } },
        documents: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' } },
      },
    });

    // รูปเดิมถูกลบหลังบันทึกสำเร็จเท่านั้น — ถ้าลบก่อนแล้วบันทึกพัง จะเหลือแถวที่ชี้ไปยัง
    // ไฟล์ที่ไม่มีอยู่ ล้มเหลวเงียบได้ เพราะไฟล์ค้างเป็นแค่ขยะที่ไม่มีใครเห็น
    if (oldPhotoKey) await deleteObject(oldPhotoKey).catch(() => {});

    await writeAudit({
      session,
      action: 'employee.personal.update',
      entityType: 'employee',
      entityId: id,
      // ไม่บันทึกค่าที่แก้ลง audit เพราะเป็นข้อมูลส่วนบุคคล — เก็บแค่ว่ามีฟิลด์ไหนถูกแตะ
      after: { fields: Object.keys(data) },
      companyId: employee.companyId,
      request,
    });

    return ok({ employee: maskSensitive(updated) });
  } catch (err) {
    return routeError('[api/employees/:id PATCH]', err);
  }
}

function canAccess(session, employee) {
  return canReachEmployee(session, employee);
}

/** คืนเลขอ่อนไหวเป็นรูปแบบปิดบัง — ค่าเต็มไม่เคยออกจากเซิร์ฟเวอร์ */
function maskSensitive(employee) {
  const out = { ...employee };
  for (const key of ENCRYPTED_FIELDS) {
    out[key] = employee[key] ? maskTail(decrypt(employee[key])) : null;
  }
  return out;
}
