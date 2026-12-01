/**
 * POST /api/attendance/device-import — นำเข้าไฟล์บันทึกเวลาจากเครื่องสแกนนิ้ว ZKTeco LX50
 *
 * body: { text: string, dryRun?: boolean, mappings?: { [deviceUserId]: employeeId | '' } }
 *
 * ขั้นตอนบนหน้าจอ: อัปโหลด → ดูตัวอย่าง (dryRun) → จับคู่รหัสในเครื่องกับพนักงาน → ยืนยัน
 *
 * กติกา:
 * - วันละแถวต่อคน (unique employeeId + workDate) เข้า = สแกนแรก ออก = สแกนสุดท้าย
 * - นำเข้าไฟล์ซ้ำหรือไฟล์ที่ช่วงวันซ้อนกันได้ — แถวที่มาจากเครื่อง (source = 'device')
 *   จะถูกรวมเวลา (เข้าเร็วสุด ออกช้าสุด) ไม่เกิดแถวซ้ำ
 * - ไม่ทับแถวที่ลงเวลาผ่านเว็บหรือฝ่ายบุคคลกรอกเอง และไม่ชุบแถวที่ถูกลบไว้ — นับเป็น "ข้าม"
 * - สาย/กลับก่อน/ชั่วโมงทำงาน คิดด้วยกติกาเดียวกับการเช็คอินผ่านเว็บ (lib/attendance.js)
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { lateOf, earlyLeaveOf, workedMinutesOf } from '@/lib/attendance';
import { parseAttlog, groupByDay, DUPLICATE_PUNCH_MINUTES } from '@/lib/zk-attlog';
import { writeAudit } from '@/lib/audit';
import { ok, badRequest, readJson, routeError, isUuid } from '@/lib/json';

const MAX_BYTES = 5 * 1024 * 1024;
const DEVICE_LABEL = 'ZKTeco LX50';

export async function POST(request) {
  const { session, response } = await authorize(request, 'attendance.manage');
  if (response) return response;

  const body = await readJson(request);
  const text = typeof body?.text === 'string' ? body.text : '';
  if (!text.trim()) return badRequest('ไม่มีข้อมูลในไฟล์');
  if (text.length > MAX_BYTES) return badRequest('ไฟล์ใหญ่เกิน 5 MB — ดึงข้อมูลจากเครื่องทีละช่วงเวลา');
  const dryRun = body?.dryRun !== false;
  const companyId = session.companyId;

  const { punches, skipped } = parseAttlog(text);
  if (!punches.length) {
    return badRequest('อ่านเวลาจากไฟล์ไม่ได้ — ต้องเป็นไฟล์ attlog.dat จากเครื่อง หรือ CSV ที่มีรหัสพนักงานและวันเวลา');
  }
  const days = groupByDay(punches);

  try {
    // ---- จับคู่รหัสในเครื่องกับพนักงาน (เฉพาะตอนยืนยัน) -------------------------
    if (!dryRun && body?.mappings && typeof body.mappings === 'object') {
      const entries = Object.entries(body.mappings).filter(([id]) => /^[0-9A-Za-z_-]{1,20}$/.test(id));
      for (const [deviceUserId, employeeId] of entries) {
        if (employeeId && !isUuid(employeeId)) return badRequest('รหัสพนักงานไม่ถูกต้อง');
      }
      const chosen = entries.map(([, e]) => e).filter(Boolean);
      if (new Set(chosen).size !== chosen.length) return badRequest('เลือกพนักงานคนเดียวให้หลายรหัสไม่ได้');
      if (chosen.length) {
        const valid = await prisma.employee.count({ where: { id: { in: chosen }, companyId } });
        if (valid !== chosen.length) return badRequest('มีพนักงานที่ไม่อยู่ในบริษัทนี้');
      }
      await prisma.$transaction(async (tx) => {
        for (const [deviceUserId, employeeId] of entries) {
          // รหัสหนึ่งเป็นของพนักงานได้คนเดียว — ถอดจากคนเดิมก่อน
          await tx.employee.updateMany({ where: { companyId, deviceUserId }, data: { deviceUserId: null } });
          if (employeeId) await tx.employee.update({ where: { id: employeeId }, data: { deviceUserId } });
        }
      });
    }

    const [employees, company] = await Promise.all([
      prisma.employee.findMany({
        where: { companyId, isActive: true },
        select: { id: true, firstName: true, lastName: true, nickname: true, employeeCode: true, deviceUserId: true, attendanceExempt: true },
        orderBy: { employeeCode: 'asc' },
      }),
      prisma.company.findUnique({
        where: { id: companyId },
        select: { workStartTime: true, workEndTime: true, lateGraceMinutes: true, lateCheckEnabled: true, breakMinutes: true },
      }),
    ]);
    const byDevice = new Map(employees.filter((e) => e.deviceUserId).map((e) => [e.deviceUserId, e]));

    // แถวที่มีอยู่แล้วของวันในไฟล์
    const mappedDays = days.filter((d) => byDevice.has(d.deviceUserId));
    const existing = mappedDays.length
      ? await prisma.attendance.findMany({
          where: {
            companyId,
            employeeId: { in: [...new Set(mappedDays.map((d) => byDevice.get(d.deviceUserId).id))] },
            workDate: { in: [...new Set(mappedDays.map((d) => new Date(`${d.workDate}T00:00:00.000Z`)))] },
            deletedAt: undefined, // เห็นแถวที่ถูกลบด้วย จะได้ไม่ชุบกลับมา
          },
        })
      : [];
    const existingKey = new Map(existing.map((r) => [`${r.employeeId}|${r.workDate.toISOString().slice(0, 10)}`, r]));

    const plan = { create: [], update: [], skip: [] };
    for (const d of mappedDays) {
      const employee = byDevice.get(d.deviceUserId);
      const prev = existingKey.get(`${employee.id}|${d.workDate}`);
      if (prev && (prev.source !== 'device' || prev.deletedAt)) {
        plan.skip.push({ ...d, employeeId: employee.id, reason: prev.deletedAt ? 'ถูกลบไว้' : prev.source === 'manual' ? 'ฝ่ายบุคคลกรอกไว้แล้ว' : 'ลงเวลาผ่านเว็บแล้ว' });
        continue;
      }
      // รวมกับแถวเดิมจากเครื่อง: เข้าเร็วสุด ออกช้าสุด
      const times = [d.checkInAt, d.checkOutAt, prev?.checkInAt, prev?.checkOutAt].filter(Boolean).map((t) => new Date(t));
      const checkInAt = new Date(Math.min(...times));
      const last = new Date(Math.max(...times));
      const checkOutAt = last - checkInAt >= DUPLICATE_PUNCH_MINUTES * 60_000 ? last : null;
      const enabled = company?.lateCheckEnabled !== false && !employee.attendanceExempt;
      const { status, lateMinutes } = lateOf({
        at: checkInAt,
        workStartTime: company?.workStartTime,
        graceMinutes: company?.lateGraceMinutes,
        enabled,
      });
      const data = {
        checkInAt,
        checkOutAt,
        status,
        lateMinutes,
        workedMinutes: workedMinutesOf({ checkInAt, checkOutAt, breakMinutes: company?.breakMinutes }),
        earlyLeaveMinutes: checkOutAt ? earlyLeaveOf({ at: checkOutAt, workEndTime: company?.workEndTime, enabled }) : 0,
      };
      const unchanged =
        prev &&
        +new Date(prev.checkInAt) === +checkInAt &&
        +(prev.checkOutAt ? new Date(prev.checkOutAt) : 0) === +(checkOutAt ?? 0);
      if (unchanged) continue;
      (prev ? plan.update : plan.create).push({ ...d, employeeId: employee.id, id: prev?.id, data });
    }

    const unmapped = new Map();
    for (const d of days) {
      if (byDevice.has(d.deviceUserId)) continue;
      const u = unmapped.get(d.deviceUserId) ?? { deviceUserId: d.deviceUserId, days: 0, punches: 0 };
      u.days += 1;
      u.punches += d.punches;
      unmapped.set(d.deviceUserId, u);
    }

    if (!dryRun) {
      await prisma.$transaction(async (tx) => {
        for (const row of plan.create) {
          await tx.attendance.create({
            data: {
              companyId,
              employeeId: row.employeeId,
              workDate: new Date(`${row.workDate}T00:00:00.000Z`),
              source: 'device',
              checkInDevice: DEVICE_LABEL,
              checkOutDevice: row.data.checkOutAt ? DEVICE_LABEL : null,
              recordedById: session.sub ?? null,
              ...row.data,
            },
          });
        }
        for (const row of plan.update) {
          await tx.attendance.update({
            where: { id: row.id },
            data: { ...row.data, checkOutDevice: row.data.checkOutAt ? DEVICE_LABEL : null },
          });
        }
      });
      await writeAudit({
        session,
        action: 'attendance.device.import',
        entityType: 'attendance',
        after: { created: plan.create.length, updated: plan.update.length, skipped: plan.skip.length, punches: punches.length },
        companyId,
        request,
      });
    }

    const name = (e) => `${e.firstName} ${e.lastName}`.trim() + (e.nickname ? ` (${e.nickname})` : '');
    const dates = days.map((d) => d.workDate);
    return ok({
      dryRun,
      punches: punches.length,
      skippedLines: skipped,
      range: { from: dates[0], to: dates.at(-1) },
      create: plan.create.length,
      update: plan.update.length,
      skipped: plan.skip.map((s) => ({ deviceUserId: s.deviceUserId, workDate: s.workDate, reason: s.reason })),
      unmapped: [...unmapped.values()],
      mapped: [...new Set(mappedDays.map((d) => d.deviceUserId))].map((id) => ({
        deviceUserId: id,
        employee: { id: byDevice.get(id).id, name: name(byDevice.get(id)) },
        days: mappedDays.filter((d) => d.deviceUserId === id).length,
      })),
      employees: employees.map((e) => ({ id: e.id, name: name(e), code: e.employeeCode, deviceUserId: e.deviceUserId })),
    });
  } catch (err) {
    return routeError('[api/attendance/device-import POST]', err);
  }
}
