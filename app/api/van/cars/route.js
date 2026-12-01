/**
 * POST /api/van/cars — เพิ่มรถเข้าระบบ
 *
 * ค่าต้นทุนทั้งหมด (ค่าเสื่อม/วัน, ค่าใช้จ่ายอื่น/วัน, อัตราสิ้นเปลือง) ถูกกรอกตั้งแต่
 * ตอนเพิ่มรถ เพราะสูตรกำไรของทุกทริปดึงจากค่าพวกนี้ — รถที่เพิ่มมาโดยไม่ใส่ค่า
 * จะทำให้ทุกงานของคันนั้นดูเหมือนกำไรเต็มทั้งที่ยังไม่ได้หักต้นทุน
 *
 * kmPerLiter ในระบบเดิมมีความหมายกลับกับชื่อ (เป็นลิตรต่อกิโลเมตร) — คงชื่อไว้
 * เพื่อให้ตัวเลขตรงกับของเดิม แต่หน้าจอถามเป็น "กม./ลิตร" แล้วกลับค่าให้ที่นี่
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { badRequest, created, readJson, routeError } from '@/lib/json';

export async function POST(request) {
  const { session, response } = await authorize(request, 'van.manage');
  if (response) return response;

  const body = await readJson(request);
  const carName = body?.carName?.trim();
  if (!carName) return badRequest('กรุณาตั้งชื่อรถ');

  const kmPerLitre = num(body.fuelEfficiency);
  if (kmPerLitre != null && kmPerLitre <= 0) return badRequest('อัตราสิ้นเปลืองต้องมากกว่า 0');

  try {
    const car = await prisma.vanCar.create({
      data: {
        companyId: session.companyId,
        carName,
        carType: body.carType === 'ELECTRIC' ? 'ELECTRIC' : 'PETROL',
        // ระบบเดิมเก็บเป็น "ลิตรต่อกิโลเมตร" — 10 กม./ลิตร จึงเก็บเป็น 0.1
        kmPerLiter: kmPerLitre ? 1 / kmPerLitre : 0.1,
        costPerKm: num(body.costPerKm) ?? 0,
        driverOtRate: num(body.driverOtRate) ?? 0,
        currentMileage: int(body.currentMileage) ?? 0,
        currentFuelPrice: num(body.currentFuelPrice) ?? 35,
        depreciationPerDay: num(body.depreciationPerDay) ?? 0,
        otherDailyCost: num(body.otherDailyCost) ?? 0,
        inServiceAt: body.inServiceAt ? new Date(`${body.inServiceAt}T00:00:00.000Z`) : new Date(),
        isActive: true,
      },
    });

    await writeAudit({
      session,
      action: 'van.car.create',
      entityType: 'van_car',
      entityId: String(car.id),
      after: { carName: car.carName, carType: car.carType },
      request,
    });

    return created({ car });
  } catch (err) {
    return routeError('[api/van/cars POST]', err);
  }
}

function num(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function int(value) {
  const n = num(value);
  return n == null ? null : Math.trunc(n);
}
