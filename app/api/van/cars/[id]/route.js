/**
 * PATCH /api/van/cars/:id — แก้ไขข้อมูลรถ หรือเปิด/ปิดการใช้งาน
 *
 * รับทั้งการแก้ทั้งฟอร์มและการสลับสวิตช์ใบเดียว ({ isActive: false }) — ช่องที่ไม่ได้
 * ส่งมาจะไม่ถูกแตะ ไม่ใช่ถูกล้างเป็นค่าว่าง
 *
 * **ปิดการใช้งานไม่ใช่การลบ** — ทริปและงานซ่อมเก่ายังอ้างถึงรถคันนี้อยู่ การลบทิ้ง
 * จะทำให้ประวัติต้นทุนย้อนหลังพัง รถที่ปิดแล้วแค่ไม่ถูกเสนอให้เลือกในงานใหม่
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { badRequest, notFound, ok, readJson, routeError } from '@/lib/json';

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'van.manage');
  if (response) return response;

  const { id } = await params;
  const carId = Number(id);
  if (!Number.isInteger(carId)) return notFound('ไม่พบรถคันนี้');

  const body = await readJson(request);
  if (!body) return badRequest('ไม่มีข้อมูลที่จะบันทึก');

  try {
    const car = await prisma.vanCar.findFirst({ where: { id: carId, companyId: session.companyId } });
    if (!car) return notFound('ไม่พบรถคันนี้');

    const data = {};
    if ('carName' in body) {
      const carName = String(body.carName ?? '').trim();
      if (!carName) return badRequest('กรุณาตั้งชื่อรถ');
      data.carName = carName;
    }
    if ('carType' in body) data.carType = body.carType === 'ELECTRIC' ? 'ELECTRIC' : 'PETROL';
    if ('fuelEfficiency' in body) {
      const kmPerLitre = num(body.fuelEfficiency);
      if (!kmPerLitre || kmPerLitre <= 0) return badRequest('อัตราสิ้นเปลืองต้องมากกว่า 0');
      // ระบบเดิมเก็บเป็น "ลิตรต่อกิโลเมตร" — 10 กม./ลิตร จึงเก็บเป็น 0.1
      data.kmPerLiter = 1 / kmPerLitre;
    }
    for (const key of ['costPerKm', 'driverOtRate', 'currentFuelPrice', 'depreciationPerDay', 'otherDailyCost']) {
      if (key in body) {
        const value = num(body[key]);
        if (value != null) data[key] = value;
      }
    }
    if ('currentMileage' in body) {
      const mileage = num(body.currentMileage);
      if (mileage != null) data.currentMileage = Math.trunc(mileage);
    }
    if ('inServiceAt' in body) {
      data.inServiceAt = body.inServiceAt ? new Date(`${body.inServiceAt}T00:00:00.000Z`) : null;
    }
    if (typeof body.isActive === 'boolean') data.isActive = body.isActive;

    if (Object.keys(data).length === 0) return badRequest('ไม่มีข้อมูลที่จะบันทึก');

    const updated = await prisma.vanCar.update({ where: { id: carId }, data });

    await writeAudit({
      session,
      action: 'van.car.update',
      entityType: 'van_car',
      entityId: String(carId),
      before: { isActive: car.isActive },
      after: { fields: Object.keys(data), isActive: updated.isActive },
      request,
    });

    return ok({ car: updated });
  } catch (err) {
    return routeError('[api/van/cars/:id PATCH]', err);
  }
}

function num(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
