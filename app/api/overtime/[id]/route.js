/**
 * PATCH /api/overtime/:id — { action: 'approve' | 'reject' | 'cancel' | 'revise' }
 *
 * นี่คือด่านที่ผู้ใช้ต้องการ: OT จะไม่ไหลเข้าเงินเดือนจนกว่าแอดมินจะกดยืนยัน
 * ใบที่จ่ายไปแล้ว (paid) ล็อกไว้ แก้ไม่ได้ทุกกรณี เพราะสลิปที่ออกไปแล้วอ้างอิงอยู่
 *
 * ผู้ตรวจแก้เวลาและชั่วโมงได้ก่อนยืนยัน (ส่ง `edit` มาพร้อม approve หรือใช้ revise
 * เพื่อแก้ไว้ก่อนโดยยังไม่ยืนยัน) — ใบส่วนใหญ่ที่ตีกลับไม่ได้ผิดทั้งใบ แค่เวลาคลาด
 * การบังคับให้พนักงานยื่นใหม่ทำให้ใบค้างข้ามรอบเงินเดือนโดยไม่จำเป็น
 */

import { prisma } from '@/lib/db';
import { authorize, can, ownsCompany } from '@/lib/session';
import { reviseOvertime, OVERTIME_KINDS } from '@/lib/payroll';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, notFound, forbidden, readJson, routeError } from '@/lib/json';

export async function GET(request, { params }) {
  const { session, response } = await authorize(request, 'overtime.view');
  if (response) return response;

  const { id } = await params;
  const row = await prisma.overtimeRequest.findUnique({
    where: { id },
    include: {
      employee: { select: { firstName: true, lastName: true, nickname: true, employeeCode: true } },
      approvedBy: { select: { fullName: true } },
    },
  });
  if (!row) return notFound('ไม่พบใบเบิก OT นี้');
  if (!canSee(session, row)) return forbidden();
  return ok({ request: row });
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request);
  if (response) return response;

  const { id } = await params;
  const body = await readJson(request);
  const action = body?.action;
  if (!['approve', 'reject', 'cancel', 'revise'].includes(action)) return badRequest('การกระทำไม่ถูกต้อง');

  try {
    const row = await prisma.overtimeRequest.findUnique({
      where: { id },
      include: { employee: { include: { company: true } } },
    });
    if (!row) return notFound('ไม่พบใบเบิก OT นี้');
    if (!canSee(session, row)) return forbidden();

    if (row.status === 'paid') {
      return badRequest('ใบนี้ถูกนำไปคิดเงินเดือนและจ่ายไปแล้ว จึงแก้ไขไม่ได้');
    }

    if (action === 'cancel') {
      const isOwner = session.employeeId && session.employeeId === row.employeeId;
      if (!isOwner && !can(session, 'overtime.approve')) return forbidden();
    } else {
      if (!can(session, 'overtime.approve')) {
        return forbidden('ไม่มีสิทธิ์ตรวจและยืนยันใบเบิก OT');
      }
      // แก้ได้เฉพาะใบที่ยังรอยืนยัน — ใบที่ยืนยันไปแล้วถูกนับเข้ายอดของรอบแล้ว
      // ถ้าต้องแก้จริงให้ยกเลิกใบแล้วยื่นใหม่ ซึ่งเห็นร่องรอยชัดกว่าการแก้เงียบ ๆ
      if (row.status !== 'pending') return badRequest('ใบนี้ได้รับการพิจารณาไปแล้ว');
      if (action === 'reject' && !body?.reason?.trim()) {
        return badRequest('กรุณาระบุเหตุผลที่ไม่อนุมัติ');
      }
    }

    // ---- ผู้ตรวจแก้เวลา/ชั่วโมง ----
    let revision = null;
    if ((action === 'revise' || action === 'approve') && body?.edit) {
      revision = buildRevision({ row, edit: body.edit, session });
      if (typeof revision === 'string') return badRequest(revision);
    }
    if (action === 'revise' && !revision) {
      return badRequest('ไม่มีอะไรเปลี่ยนแปลง');
    }

    const data =
      action === 'approve'
        ? { ...revision, status: 'approved', approvedById: session.sub, approvedAt: new Date(), rejectReason: null }
        : action === 'reject'
          ? {
              status: 'rejected',
              approvedById: session.sub,
              approvedAt: new Date(),
              rejectReason: body.reason.trim(),
            }
          : action === 'revise'
            ? revision
            : { status: 'cancelled', cancelledAt: new Date() };

    const updated = await prisma.overtimeRequest.update({ where: { id }, data });

    await writeAudit({
      session,
      action: `overtime.${action}`,
      entityType: 'overtime_request',
      entityId: id,
      before: revision
        ? { status: row.status, startTime: row.startTime, endTime: row.endTime, hours: Number(row.hours), amount: Number(row.amount) }
        : { status: row.status },
      after: revision
        ? {
            status: updated.status,
            startTime: updated.startTime,
            endTime: updated.endTime,
            hours: Number(updated.hours),
            amount: Number(updated.amount),
            note: revision.revisedNote,
          }
        : { status: updated.status, amount: Number(row.amount) },
      companyId: row.companyId,
      request,
    });

    return ok({ request: updated });
  } catch (err) {
    return routeError('[api/overtime/:id PATCH]', err);
  }
}

function canSee(session, row) {
  if (session.employeeId && session.employeeId === row.employeeId) return true; // ใบของตัวเอง
  // ข้ามบริษัทได้ตามขอบเขตของสิทธิ์ ไม่ใช่ตามตำแหน่ง (ดู lib/session.js)
  if (!ownsCompany(session, row.companyId, 'overtime.view')) return false;
  return can(session, 'overtime.approve'); // ใบของคนอื่นดูได้เมื่อเป็นผู้ตรวจ
}

/**
 * ตรวจและคิดยอดใหม่จากสิ่งที่ผู้ตรวจแก้ คืนสตริง = ข้อความผิดพลาด, null = ไม่มีอะไรเปลี่ยน
 *
 * คิดด้วย reviseOvertime() ซึ่งเรียก computeOvertime() ตัวเดียวกับตอนยื่น — ยอดที่
 * ผู้ตรวจเห็นบนหน้าจอกับที่บันทึกจริงจึงมาจากสูตรเดียวกันเสมอ
 */
function buildRevision({ row, edit, session }) {
  const startTime = edit.startTime ?? row.startTime;
  const endTime = edit.endTime ?? row.endTime;
  const breakMinutes = edit.breakMinutes == null ? Number(row.breakMinutes) : Number(edit.breakMinutes);
  const kind = edit.kind ?? row.kind;
  const note = String(edit.note ?? '').trim();

  if (!OVERTIME_KINDS.some((k) => k.key === kind)) return 'ประเภท OT ไม่ถูกต้อง';
  if (!Number.isFinite(breakMinutes) || breakMinutes < 0 || breakMinutes > 480) {
    return 'เวลาพักต้องอยู่ระหว่าง 0–480 นาที';
  }
  for (const [label, value] of [['เวลาเริ่ม', startTime], ['เวลาเลิก', endTime]]) {
    if (value && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(value))) return `${label}ไม่ถูกต้อง (รูปแบบ HH:MM)`;
  }

  const computed = reviseOvertime({
    workDate: row.workDate,
    startTime,
    endTime,
    breakMinutes,
    kind,
    hoursOverride: edit.hours,
    baseSalary: row.employee?.baseSalary,
    employee: row.employee,
    company: row.employee?.company,
  });

  /**
   * ตัวคูณและค่าจ้างรายชั่วโมงยึดของที่ snapshot ไว้ในใบตั้งแต่ตอนยื่น
   *
   * การคิดใหม่จากเงินเดือนปัจจุบันทำให้ใบที่ยื่นไว้เดือนก่อนแล้วเพิ่งมาตรวจ เปลี่ยน
   * ยอดตามการขึ้นเงินเดือนที่เพิ่งเกิด ทั้งที่งานทำไปตั้งแต่ตอนเรทเก่า — และทำให้
   * ยอดที่ผู้ตรวจเห็นบนหน้าจอ (ซึ่งคิดจาก snapshot) ไม่ตรงกับที่บันทึกจริง
   *
   * ยกเว้นใบที่เบิกเบี้ยเลี้ยงอย่างเดียวแต่เดิม (ไม่มีเรทติดมา) และใบที่ผู้ตรวจ
   * เปลี่ยนชนิดวัน ซึ่งตัวคูณต้องเปลี่ยนตาม
   */
  // สลับระหว่าง OT ขับรถ (เรทพิเศษ) กับ OT ทั่วไป (จากเงินเดือน) — ฐานค่าจ้างคนละตัว ต้องคิดใหม่
  const rateBasisChanged = (kind === 'driving') !== (row.kind === 'driving');
  const hourlyRate =
    Number(row.hourlyRate) > 0 && !rateBasisChanged ? Number(row.hourlyRate) : computed.hourlyRate;
  const multiplier =
    kind !== row.kind || !(Number(row.multiplier) > 0) ? computed.multiplier : Number(row.multiplier);
  const amount = Math.round(computed.hours * multiplier * hourlyRate * 100) / 100;

  if (computed.hours > 12) return 'ชั่วโมง OT เกิน 12 ชั่วโมงต่อวัน กรุณาตรวจเวลาอีกครั้ง';
  if (computed.hours <= 0 && Number(row.allowanceAmount ?? 0) <= 0) {
    return 'แก้แล้วใบนี้จะไม่เหลืออะไรให้เบิก — ถ้าต้องการตัดทั้งใบให้กดไม่อนุมัติแทน';
  }

  const changed =
    startTime !== row.startTime ||
    endTime !== row.endTime ||
    breakMinutes !== Number(row.breakMinutes) ||
    kind !== row.kind ||
    computed.hours !== Number(row.hours);
  if (!changed) return null;

  // เหตุผลบังคับกรอก — ยอดที่ลดลงโดยไม่มีคำอธิบายคือเรื่องที่พนักงานต้องมาตามถาม
  if (note.length < 5) return 'กรุณาระบุเหตุผลที่แก้ไข เพื่อให้พนักงานเห็นว่าทำไมยอดไม่เท่าที่ยื่น';

  return {
    startTime,
    endTime,
    breakMinutes,
    kind,
    hours: computed.hours,
    multiplier,
    hourlyRate,
    amount,
    revisedAt: new Date(),
    revisedById: session.sub,
    revisedNote: note,
    // เก็บค่าที่พนักงานยื่นมาไว้เฉพาะครั้งแรกที่ถูกแก้ — แก้รอบสองต้องยังเทียบกับ
    // ตัวเลขที่พนักงานกรอกเอง ไม่ใช่กับที่ผู้ตรวจแก้ไว้รอบก่อน
    ...(row.revisedAt
      ? {}
      : {
          originalStartTime: row.startTime,
          originalEndTime: row.endTime,
          originalHours: row.hours,
          originalAmount: row.amount,
        }),
  };
}
