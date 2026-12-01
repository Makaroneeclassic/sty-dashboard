/**
 * POST /api/van/trips — เพิ่มทริปรถ
 *
 * สร้างสองแถวในทรานแซกชันเดียว:
 *   VanBooking  ตารางงาน — ขึ้นบนปฏิทินและใช้ตรวจว่ารถ/คนขับชนกันไหม
 *   VanTrip     ตัวงานเอง สถานะ ESTIMATED พร้อมราคาที่เสนอไว้
 *
 * สองแถวเพราะระบบเดิมแยกกันแบบนี้: การจองคือ "รับงานไว้" ส่วนทริปคือ "งานที่ทำ
 * พร้อมต้นทุนกำไร" — ทริปที่ยังไม่ออกเดินทางจึงมีราคาที่เสนอแต่ยังไม่มีต้นทุนจริง
 * ผูกกันด้วย booking.tripId เหมือนที่ระบบเดิมทำตอนเริ่มเดินทาง
 *
 * ถ้าอ้างอิงใบเสนอราคา (quotationId) ระบบจะดึงชื่อลูกค้าและยอดเงินจากใบนั้นมาเป็น
 * ค่าตั้งต้น — ยอดที่บันทึกจึงตรงกับที่เสนอลูกค้าไปจริง ไม่ใช่ตัวเลขที่พิมพ์ใหม่
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { findBookingConflicts } from '@/lib/van';
import { parseThaiLocal } from '@/lib/thai';
import {
  tagBusinessLine,
  findUsableDocuments,
  linkDocumentsToJob,
  pickableCompanyIds,
} from '@/lib/quotation-source';
import { resolvePlace } from '@/lib/maps';
import { notifyVanTrip } from '@/lib/van-notify';
import { writeAudit } from '@/lib/audit';
import { badRequest, conflict, created, readJson, routeError } from '@/lib/json';

export async function POST(request) {
  const { session, response } = await authorize(request, 'van.manage');
  if (response) return response;

  const body = await readJson(request);
  if (!body) return badRequest('ไม่มีข้อมูลที่จะบันทึก');

  const pickupAt = toDate(body.pickupAt);
  const returnAt = toDate(body.returnAt);

  if (!body.customerName?.trim()) return badRequest('กรุณาระบุชื่อลูกค้า');
  if (!pickupAt) return badRequest('กรุณาระบุวันเวลารับรถ');
  if (!returnAt) return badRequest('กรุณาระบุวันเวลาส่งคืน');
  if (returnAt <= pickupAt) return badRequest('เวลาส่งคืนต้องอยู่หลังเวลารับรถ');

  const carId = toInt(body.carId);
  const driverId = toInt(body.driverId);
  const price = toNumber(body.price);

  try {
    // ใบเสนอราคาที่อ้างถึงต้องเป็นของบริษัทเดียวกันและลูกค้ายืนยันแล้วเท่านั้น
    //
    // ค้นด้วย id อย่างเดียวก่อนแล้วค่อยไล่เช็คทีละเงื่อนไข เพื่อบอกได้ว่า "ไม่ผ่าน
    // เพราะอะไร" — เดิมรวมทุกเงื่อนไขไว้ใน where เดียวแล้วตอบว่าไม่พบใบเสนอราคา
    // ซึ่งอ่านแล้วไม่รู้ว่าใบที่เพิ่งเลือกมาจากรายการหายไปไหน
    /**
      * เอกสารต้นทางของทริปนี้ — เลือกได้หลายใบ
      *
      * ลูกค้าบางรายให้เรียกเก็บเป็นรอบ (มัดจำใบหนึ่ง ยอดที่เหลืออีกใบ) ทริปเดียวจึง
      * ผูกกับหลายใบได้ และไม่จำเป็นต้องเป็นใบเสนอราคา — ใบแจ้งหนี้ก็ใช้เปิดทริปได้
      * เพราะลูกค้าหลายรายข้ามขั้นใบเสนอราคาไปเลย
      *
      * รับ quotationId ตัวเดียวต่อไปด้วย เผื่อมีที่เรียกแบบเดิมค้างอยู่
      */
     const sourceIds = Array.isArray(body.quotationIds)
       ? body.quotationIds
       : [body.quotationId].filter(Boolean);

     // ชุดบริษัทเดียวกับที่ตัวเลือกเอกสารใช้ — เลือกได้แล้วต้องบันทึกผ่านเสมอ
     const companyIds = await pickableCompanyIds(session, 'van.manage');

     const { docs: sourceDocs, error: sourceError } = await findUsableDocuments({
       ids: sourceIds,
       companyIds,
       workLabel: 'งานรถตู้',
       businessLine: 'van',
       // ใบเดียวเปิดทริปได้ครั้งเดียว — ไม่งั้นยอดขายของใบนั้นถูกนับซ้ำในภาพรวมธุรกิจ
       jobType: 'van_booking',
     });
     if (sourceError) return badRequest(sourceError);

     // ใบแรกเป็นตัวแทนสำหรับข้อมูลลูกค้าและหมายเหตุ ส่วนยอดเงินรวมทุกใบ
     const quotation = sourceDocs[0] ?? null;

     /**
      * ทริปเปิดในนามบริษัทที่ออกเอกสาร ไม่ใช่บริษัทที่พนักงานสังกัด
      *
      * รายได้ของงานต้องอยู่กับนิติบุคคลที่ออกใบให้ลูกค้า และรถกับลูกค้าก็อยู่บริษัท
      * เดียวกันนั้น — ถ้าเปิดในนามบริษัทของพนักงาน จะได้การจองที่อ้างรถของอีกบริษัท
      * แล้วการตรวจคิวชนกับรายงานรายได้จะมองคนละชุดข้อมูลกัน
      *
      * ไม่ได้อ้างเอกสารเลย = งานที่รับเองหน้างาน เปิดในบริษัทของผู้ใช้ตามเดิม
      */
     /**
      * ทริปอยู่บริษัทเดียวกับ "งาน" ไม่ใช่บริษัทที่พนักงานสังกัด
      *
      * ลำดับ: บริษัทที่ออกเอกสาร → บริษัทเจ้าของรถที่เลือก → บริษัทของผู้ใช้
      *
      * ข้อสองสำคัญกว่าที่คิด: ในเครือที่รถทั้งหมดจดในนามบริษัทหนึ่ง แต่พนักงานถูกจ้าง
      * ในนามอีกบริษัทหนึ่ง งานที่เปิดโดยไม่อ้างเอกสารจะไปตกอยู่ผิดบริษัท ผลคือ
      * การจองอ้างรถของอีกบริษัท การตรวจคิวชนมองคนละชุดข้อมูล และการแจ้งเตือน
      * หาปลายทางไม่เจอเพราะกลุ่ม LINE/Telegram ผูกไว้กับบริษัทที่มีรถ
      * (เจอจริง: ทริป #77 #78 เปิดในนาม R3000 แต่ใช้รถของ ORBIT แล้วแจ้งเตือนเงียบ)
      */
     const car = carId
       ? await prisma.vanCar.findUnique({ where: { id: carId }, select: { companyId: true } })
       : null;
     const jobCompanyId = quotation?.companyId ?? car?.companyId ?? session.companyId;
     // เอกสารหลายใบต้องมาจากบริษัทเดียวกัน ไม่งั้นทริปเดียวจะคร่อมสองนิติบุคคล
     if (sourceDocs.some((d) => d.companyId !== jobCompanyId)) {
       return badRequest('เอกสารที่เลือกมาจากคนละบริษัท — เปิดทริปเดียวจากเอกสารของบริษัทเดียวเท่านั้น');
     }

    /**
     * ความยาวของช่องข้อความ — ตรวจก่อนถึงฐานข้อมูล
     *
     * ผู้ใช้วางลิงก์แผนที่ยาว ๆ หรือรายการสถานที่หลายบรรทัดลงช่องจุดรับได้ง่ายมาก
     * ถ้าปล่อยไปชนความยาวคอลัมน์ Prisma จะตอบกลับมาโดยไม่บอกว่าเป็นช่องไหน
     * (เจอจริง: เปิดทริปไม่ได้เพราะจุดรับยาว 660 ตัวอักษร ผู้ใช้เห็นแค่ "เกิดข้อผิดพลาดในระบบ")
     *
     * ลิงก์แผนที่ที่ระบบสร้างจากข้อความยาวกว่าข้อความต้นทางเสมอ จึงตรวจตัวที่จะเก็บจริง
     */
    const tooLong = [
      ['จุดรับ (ต้นทาง)', body.pickupLocation, 500],
      ['ลิงก์แผนที่จุดรับ', resolvePlace(body.pickupLocation).url, 500],
      ['ปลายทาง', body.dropoffLocation, 500],
      ['ลิงก์แผนที่ปลายทาง', resolvePlace(body.dropoffLocation).url, 500],
      ['ชื่อผู้จอง', body.customerName, 255],
      ['เบอร์โทร', body.customerPhone, 50],
      ['หมวดงาน', body.category, 100],
    ].find(([, value, max]) => String(value ?? '').length > max);

    if (tooLong) {
      const [label, value, max] = tooLong;
      return badRequest(
        `ช่อง "${label}" ยาวเกินไป (${String(value).length} ตัวอักษร รับได้ไม่เกิน ${max}) — ` +
          'ถ้าเป็นรายการหลายจุด ให้ใส่จุดแรกที่นี่แล้วเขียนที่เหลือไว้ในช่องหมายเหตุ'
      );
    }

    // ---- กันงานซ้ำ ----
    // การตรวจชนคิวด้านล่างดูจากรถและคนขับ งานที่ยังไม่ระบุรถจึงหลุดผ่านไปได้ทั้งหมด
    // ในข้อมูลจริงมีลูกค้ารายเดียวถูกบันทึกซ้ำสามครั้งด้วยวันเวลาเดียวกัน ทำให้ยอด
    // "เสร็จสิ้น" ในหน้าสรุปนับรายได้ของงานเดียวสามรอบ
    const duplicate = await prisma.vanBooking.findFirst({
      where: {
        companyId: jobCompanyId,
        customerName: body.customerName.trim(),
        pickupAt,
        status: { not: 'CANCELLED' },
      },
      select: { id: true, status: true },
    });
    if (duplicate) {
      return conflict(
        `มีงานของ ${body.customerName.trim()} วันเวลานี้อยู่แล้ว (งาน #${duplicate.id}) — เปิดงานเดิมแทนการสร้างใหม่ หรือแก้เวลาก่อนบันทึก`
      );
    }

    if (carId || driverId) {
      const conflicts = await findBookingConflicts({
        companyId: jobCompanyId,
        carId,
        driverId,
        pickupAt,
        returnAt,
      });
      if (conflicts.length > 0) {
        const first = conflicts[0];
        return conflict(
          `ช่วงเวลานี้ชนกับงานของ ${first.customerName ?? 'ลูกค้ารายอื่น'} — เปลี่ยนรถ คนขับ หรือเวลา แล้วลองใหม่`
        );
      }
    }

    // เรียกเก็บหลายรอบ = ยอดของงานคือผลรวมของทุกใบ ไม่ใช่ยอดของใบแรก
    const sourceTotal = sourceDocs.reduce((sum, d) => sum + Number(d.grandTotal ?? 0), 0);
    const quotedTotal = price ?? (sourceDocs.length > 0 ? sourceTotal : null);
    const noteParts = [
      sourceDocs.length > 0 ? `อ้างอิง${sourceDocs.map((d) => d.docNumber).join(', ')}` : null,
      body.notes?.trim() || null,
    ].filter(Boolean);

    const result = await prisma.$transaction(async (tx) => {
      const booking = await tx.vanBooking.create({
        data: {
          companyId: jobCompanyId,
          // ใครเป็นคนรับงานนี้เข้ามา — หน้ารายละเอียดต้องตอบได้โดยไม่ต้องไปเปิด Audit Log
          createdById: session.sub,
          customerName: body.customerName.trim(),
          customerPhone: body.customerPhone?.trim() || null,
          carId,
          driverId,
          pickupAt,
          returnAt,
          customerId: toInt(body.customerId),
          pickupLocation: body.pickupLocation?.trim() || null,
          // ผู้ใช้พิมพ์ได้ทั้งลิงก์ที่แชร์มาจากแอปและชื่อสถานที่ — ทั้งสองแบบถูกทำเป็น
          // ลิงก์ที่กดแล้วเปิดแผนที่ได้ทันที คนขับจึงไม่ต้องมาพิมพ์ค้นเองอีกรอบ
          pickupMapUrl: resolvePlace(body.pickupLocation).url,
          dropoffLocation: body.dropoffLocation?.trim() || null,
          dropoffMapUrl: resolvePlace(body.dropoffLocation).url,
          passengerCount: toInt(body.passengerCount),
          estimatedPrice: quotedTotal,
          depositAmount: toNumber(body.depositAmount) ?? 0,
          category: body.category?.trim() || null,
          bookingType: body.bookingType === 'TRANSFER' ? 'TRANSFER' : 'LONG_TERM',
          notes: noteParts.join(' · ') || null,
          // งานที่บันทึกจากใบเสนอราคาที่ลูกค้ายืนยันแล้ว ไม่ต้องรอยืนยันซ้ำ
          status: quotation ? 'CONFIRMED' : 'PENDING',
          confirmedAt: quotation ? new Date() : null,
        },
      });

      const trip = await tx.vanTrip.create({
        data: {
          companyId: jobCompanyId,
          bookingId: booking.id,
          customerName: booking.customerName,
          destination: booking.dropoffLocation,
          category: booking.category,
          status: 'ESTIMATED',
          estDistance: toNumber(body.estDistance),
          estDays: toInt(body.estDays) ?? daysBetween(pickupAt, returnAt),
          estPrice: quotedTotal,
          quotedTotal,
          carId,
          driverId,
        },
      });

      await tx.vanBooking.update({ where: { id: booking.id }, data: { tripId: trip.id } });

      // ผูกเอกสารกับ "การจอง" ไม่ใช่ "ทริป" — การจองคือสิ่งที่มีตัวตนตั้งแต่ตกลงกัน
      // ส่วนทริปเกิดตอนออกเดินทางจริงและถูกสร้างใหม่ได้ถ้างานถูกเลื่อน
      await linkDocumentsToJob(tx, {
        companyId: jobCompanyId,
        jobType: 'van_booking',
        jobId: booking.id,
        documentIds: sourceDocs.map((d) => d.id),
      });

      return { booking, trip };
    });

    // ใบที่ยังไม่ได้ระบุสายธุรกิจ ถูกติดป้ายให้จากการใช้งานจริง
    for (const d of sourceDocs) tagBusinessLine(d.id, 'van').catch(() => {});

    await writeAudit({
      session,
      action: 'van.trip.create',
      entityType: 'van_trip',
      entityId: String(result.trip.id),
      after: {
        customerName: result.booking.customerName,
        customerPhone: result.booking.customerPhone,
        quotedTotal,
        quotation: sourceDocs.map((d) => d.docNumber).join(', ') || null,
      },
      request,
    });

    // อ่านการจองกลับจากฐานข้อมูลเพื่อประกอบข้อความ — ชุดเดียวกับปุ่ม "ส่งแจ้งเตือนอีกครั้ง"
    notifyVanTrip(result.booking.id).catch(() => {});

    return created({ booking: result.booking, trip: result.trip });
  } catch (err) {
    return routeError('[api/van/trips POST]', err);
  }
}

/**
 * วันเวลาที่ผู้ใช้กรอกคือ **เวลาไทย** เสมอ
 *
 * `new Date('2026-09-04T18:00')` ตีความสตริงนี้ตามเขตเวลาของเครื่องที่รัน —
 * บนเซิร์ฟเวอร์ที่เป็น UTC หกโมงเย็นที่กรอกจึงถูกบันทึกเป็นตีหนึ่งของวันถัดไป
 * ตามเวลาไทย แล้วคนขับกดรับงานไม่ได้เพราะระบบคิดว่ายังไม่ถึงเวลารับรถ
 */
const toDate = parseThaiLocal;

function toInt(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function toNumber(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** จำนวนวันเช่า — เศษของวันปัดขึ้น เพราะคิดค่าเสื่อมเป็นรายวันเต็มวัน */
function daysBetween(from, to) {
  return Math.max(1, Math.ceil((to - from) / 86_400_000));
}
