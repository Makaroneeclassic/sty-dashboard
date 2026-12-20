/**
 * GET /api/export?type=<ชุดข้อมูล>[&company=&from=&to=&period=] — ดาวน์โหลดเป็น CSV
 *
 * ปลายทางเดียวสำหรับทุกหน้ารายการ แทนที่จะเขียนปุ่มดาวน์โหลดแยกในแต่ละ route:
 * ทุกชุดข้อมูลประกาศไว้ในตาราง DATASETS ด้านล่างพร้อม "สิทธิ์ที่ต้องมี" และ
 * "ขอบเขตบริษัท" ของตัวเอง — เพิ่มชุดใหม่ = เพิ่มหนึ่งรายการในตาราง
 *
 * ทำไมต้องมี: ทีมบัญชีต้องคีย์ตัวเลขจากหน้าจอเข้าโปรแกรมบัญชีเองทุกเดือน
 * ซึ่งเป็นจุดที่ตัวเลขเพี้ยนได้ง่ายที่สุดและตรวจย้อนยากที่สุด
 *
 * ข้อมูลอ่อนไหวถูกกันไว้ตั้งแต่ระดับคอลัมน์: ไฟล์พนักงานไม่มีเลขบัตรประชาชนและ
 * เลขบัญชีธนาคาร (ซึ่งเข้ารหัสอยู่ในฐานข้อมูล) และเงินเดือนขึ้นเฉพาะคนที่มีสิทธิ์
 * ดูเงินเดือนจริง ๆ — ไฟล์ CSV ถูกส่งต่อทางแชทได้ง่ายกว่าหน้าจอมาก
 */

import { prisma } from '@/lib/db';
import { authorize, companyScope, employeeScope, ownerScope } from '@/lib/session';
import { can } from '@/lib/rbac';
import { isUuid, badRequest } from '@/lib/json';
import { toCsv, csvResponse, fileNameOf, asText, formatDate, formatDateTime } from '@/lib/csv';
import { parseThaiLocal } from '@/lib/thai';
import { EXPENSE_CATEGORY, EXPENSE_STATUS_LABEL } from '@/lib/expense';
import { ADVANCE_STATUS } from '@/lib/advance';
import { PURCHASE_STATUS_LABEL, PRIORITY_LABEL, hideOthersDrafts } from '@/lib/purchase';
import { ITEM_TYPES } from '@/lib/inventory';
import {
  buildStockTimeline,
  combineTimeline,
  summariseTimeline,
  timelineKindLabel,
} from '@/lib/catering-stock-timeline';
import { ATTENDANCE_STATUS, formatMinutes } from '@/lib/attendance';
import { OVERTIME_STATUS_LABEL, currentPeriod } from '@/lib/payroll';
import { SALES_DOC_TYPES, SALES_STATUS_LABEL } from '@/lib/tax';
import { writeAudit } from '@/lib/audit';
import { costCenterLabel } from '@/lib/cost-center';

const nameOf = (p) => (p ? (p.nickname || `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim()) : '');
const num = (v) => (v == null ? '' : Number(v));

const DATASETS = {
  // ---- เบิกจ่าย ----
  expenses: {
    permission: 'expense.view',
    label: 'เบิกจ่าย',
    async rows({ session, where }) {
      return prisma.expenseClaim.findMany({
        where: { ...ownerScope(session, 'expense.view'), ...where },
        include: { employee: { select: { firstName: true, lastName: true, nickname: true, employeeCode: true } } },
        orderBy: { claimDate: 'desc' },
        take: 5000,
      });
    },
    columns: [
      { label: 'เลขที่', map: (r) => r.claimNo },
      { label: 'วันที่', map: (r) => formatDate(r.claimDate) },
      { label: 'รหัสพนักงาน', map: (r) => r.employee?.employeeCode },
      { label: 'ผู้เบิก', map: (r) => nameOf(r.employee) },
      { label: 'รายการ', map: (r) => r.title },
      { label: 'หมวด', map: (r) => EXPENSE_CATEGORY[r.category]?.label ?? r.category },
      { label: 'ธุรกิจ (ศูนย์ต้นทุน)', map: (r) => costCenterLabel(r.businessLine) },
      { label: 'จำนวนเงิน', map: (r) => num(r.amount) },
      { label: 'สถานะ', map: (r) => EXPENSE_STATUS_LABEL[r.status] ?? r.status },
      { label: 'วันที่จ่าย', map: (r) => formatDate(r.paidAt) },
      { label: 'มีใบเสร็จแนบ', map: (r) => Boolean(r.receiptKey) },
    ],
    dateField: 'claimDate',
  },

  // ---- เงินทดรองจ่าย ----
  advances: {
    permission: 'advance.view',
    label: 'เงินทดรองจ่าย',
    async rows({ session, where }) {
      return prisma.cashAdvance.findMany({
        where: { ...ownerScope(session, 'advance.view', 'requesterId'), ...where },
        include: { requester: { select: { firstName: true, lastName: true, nickname: true, employeeCode: true } } },
        orderBy: { createdAt: 'desc' },
        take: 5000,
      });
    },
    columns: [
      { label: 'เลขที่', map: (r) => r.requestNo },
      { label: 'วันที่ขอ', map: (r) => formatDate(r.createdAt) },
      { label: 'ผู้เบิก', map: (r) => nameOf(r.requester) },
      { label: 'วัตถุประสงค์', map: (r) => r.purpose },
      { label: 'ธุรกิจ (ศูนย์ต้นทุน)', map: (r) => costCenterLabel(r.businessLine) },
      { label: 'ยอดที่เบิก', map: (r) => num(r.requestedAmount) },
      { label: 'ใช้จริง', map: (r) => num(r.spentAmount) },
      { label: 'ส่วนต่าง', map: (r) => num(r.differenceAmount) },
      { label: 'กำหนดเคลียร์', map: (r) => formatDate(r.clearingDueAt) },
      { label: 'สถานะ', map: (r) => ADVANCE_STATUS[r.status]?.short ?? r.status },
    ],
    dateField: 'createdAt',
  },

  // ---- ใบขอซื้อ ----
  purchase: {
    permission: 'purchase.view',
    label: 'ใบขอซื้อ',
    async rows({ session, where }) {
      return prisma.purchaseRequest.findMany({
        // ร่างเป็นของผู้ขอคนเดียว — ไม่ส่งออกร่างของคนอื่น
        where: { AND: [ownerScope(session, 'purchase.view', 'requesterId'), hideOthersDrafts(session)], deletedAt: null, ...where },
        include: {
          requester: { select: { firstName: true, lastName: true, nickname: true, employeeCode: true } },
          department: { select: { name: true } },
          company: { select: { code: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 5000,
      });
    },
    columns: [
      { label: 'เลขที่', map: (r) => r.prNumber },
      { label: 'วันที่ขอ', map: (r) => formatDate(r.createdAt) },
      { label: 'ผู้ขอ', map: (r) => nameOf(r.requester) },
      { label: 'แผนก', map: (r) => r.department?.name },
      { label: 'รายการ', map: (r) => r.title },
      { label: 'ธุรกิจ (ศูนย์ต้นทุน)', map: (r) => costCenterLabel(r.businessLine) },
      { label: 'เหตุผล', map: (r) => r.justification },
      { label: 'ความเร่งด่วน', map: (r) => PRIORITY_LABEL[r.priority] ?? r.priority },
      { label: 'มูลค่ารวม', map: (r) => num(r.totalAmount) },
      { label: 'ต้องการภายใน', map: (r) => formatDate(r.neededBy) },
      { label: 'สถานะ', map: (r) => PURCHASE_STATUS_LABEL[r.status] ?? r.status },
      // ขอซื้อในนามบริษัทไหนในเครือ + หลักฐานการจ่าย/รับของ (บังคับตั้งแต่มีขั้นแนบสลิป/ใบเสร็จ)
      { label: 'บริษัท', map: (r) => r.company?.code },
      { label: 'วันที่สั่งซื้อ/โอนเงิน', map: (r) => formatDate(r.orderedAt) },
      { label: 'เลขอ้างอิงการโอน', map: (r) => r.paymentRef ?? '' },
      { label: 'มีสลิปโอน', map: (r) => Boolean(r.paymentSlipKey) },
      { label: 'วันที่รับของ', map: (r) => formatDate(r.receivedAt) },
      { label: 'มีใบเสร็จ', map: (r) => Boolean(r.receiptKey) },
    ],
    dateField: 'createdAt',
  },

  // ---- เอกสารขาย ----
  sales: {
    permission: 'sales.view',
    label: 'เอกสารขาย',
    async rows({ session, where }) {
      return prisma.salesDocument.findMany({
        where: { ...companyScope(session, 'sales.view'), deletedAt: null, ...where },
        orderBy: { issueDate: 'desc' },
        take: 5000,
      });
    },
    columns: [
      { label: 'เลขที่', map: (r) => r.docNumber },
      { label: 'ชนิด', map: (r) => SALES_DOC_TYPES[r.docType]?.labelTh ?? r.docType },
      { label: 'วันที่', map: (r) => formatDate(r.issueDate) },
      { label: 'ลูกค้า', map: (r) => r.customerName },
      { label: 'เลขผู้เสียภาษี', map: (r) => asText(r.customerTaxId) },
      { label: 'ก่อนภาษี', map: (r) => num(r.vatBase) },
      { label: 'VAT', map: (r) => num(r.vatAmount) },
      { label: 'ยอดสุทธิ', map: (r) => num(r.grandTotal) },
      { label: 'รับชำระแล้ว', map: (r) => num(r.paidAmount) },
      { label: 'คงค้าง', map: (r) => num(Number(r.grandTotal) - Number(r.paidAmount)) },
      { label: 'สถานะ', map: (r) => SALES_STATUS_LABEL[r.status] ?? r.status },
    ],
    dateField: 'issueDate',
  },

  // ---- คลังสินค้า ----
  inventory: {
    permission: 'inventory.view',
    label: 'คลังสินค้า',
    async rows({ session, where }) {
      return prisma.inventoryItem.findMany({
        where: { ...companyScope(session, 'inventory.view'), isActive: true, ...where },
        orderBy: { sku: 'asc' },
        take: 5000,
      });
    },
    columns: [
      { label: 'SKU', map: (r) => r.sku },
      { label: 'ชื่อรายการ', map: (r) => r.name },
      { label: 'ประเภท', map: (r) => ITEM_TYPES[r.itemType]?.label ?? r.itemType },
      { label: 'หมวด', map: (r) => r.category },
      { label: 'คงเหลือ', map: (r) => num(r.quantity) },
      { label: 'หน่วย', map: (r) => r.unit },
      { label: 'จุดสั่งซื้อ', map: (r) => num(r.reorderPoint) },
      { label: 'ต้นทุน/หน่วย', map: (r) => num(r.unitCost) },
      { label: 'มูลค่ารวม', map: (r) => num(Number(r.quantity) * Number(r.unitCost ?? 0)) },
      { label: 'ที่เก็บ', map: (r) => r.location },
    ],
  },

  /**
   * ไทม์ไลน์วัตถุดิบหม้อโปรด — ของเข้า ของออก และยอดคงเหลือระหว่างทาง
   *
   * ไม่ได้ดึงจากตารางเดียวเหมือนชุดอื่น เพราะต้องมีแถว "ยอดยกมา/ยกไป" คั่นให้
   * ยอดคงเหลือแต่ละบรรทัดอ่านแล้วตรวจย้อนได้ (ดู lib/catering-stock-timeline.js)
   *
   * บังคับเลือกช่วงวันที่เสมอ — ไฟล์ที่ไม่มีขอบเขตเวลาไม่มีความหมายกับงานบัญชี
   * และไทม์ไลน์ทั้งฐานจะใหญ่จนเปิดไม่ไหว
   */
  catering_stock_timeline: {
    permission: 'catering.view',
    label: 'ไทม์ไลน์คลังวัตถุดิบ',
    requiresRange: true,
    async rows({ session, searchParams }) {
      const scope = companyScope(session, 'catering.view');
      /**
       * ขอบเขตวันคิดตามเวลาไทย ไม่ใช่ UTC
       *
       * รายการที่บันทึกตอนตีสองของวันที่ 1 (ไทย) คือ 19:00 ของวันที่ 31 ในเวลา UTC —
       * ถ้าตัดที่เที่ยงคืน UTC รายการช่วงเช้ามืดจะหลุดออกจากไฟล์โดยที่ไม่มีใครสังเกต
       * และยอดยกมา/ยกไปจะไม่ตรงกับรายการที่แสดง
       */
      const fromKey = searchParams.get('from');
      const toKey = searchParams.get('to');
      const rows = await buildStockTimeline(prisma, {
        companyIds: scope.companyId?.in ?? (scope.companyId ? [scope.companyId] : undefined),
        from: parseThaiLocal(`${fromKey}T00:00:00`),
        to: parseThaiLocal(`${toKey}T23:59:59`),
        includeIdle: searchParams.get('idle') === '1',
      });
      // โหมดรวม — แทรกบรรทัดสรุปไว้หัวก้อนของวัตถุดิบแต่ละตัว
      return searchParams.get('combined') === '1' ? combineTimeline(rows) : rows;
    },
    columns: [
      {
        label: 'วันที่-เวลา',
        map: (r) => (r.kind === 'move' ? formatDateTime(r.at) : r.at ? formatDate(r.at) : ''),
      },
      { label: 'รหัส', map: (r) => r.sku ?? '' },
      { label: 'วัตถุดิบ', map: (r) => r.name ?? '' },
      { label: 'หมวด', map: (r) => r.categoryName ?? '' },
      { label: 'หน่วย', map: (r) => r.unit ?? '' },
      // แถวคั่นระหว่างก้อนต้องว่างทุกช่อง ไม่ใช่โชว์ชื่อประเภทที่ไม่มีอยู่จริง
      { label: 'ประเภท', map: (r) => (r.kind === 'spacer' ? '' : timelineKindLabel(r)) },
      { label: 'ล็อต', map: (r) => r.lotNumber ?? '' },
      { label: 'วันหมดอายุ', map: (r) => (r.expiryDate ? formatDate(r.expiryDate) : '') },
      { label: 'เข้า', map: (r) => (r.inQty == null ? '' : r.inQty) },
      { label: 'ออก', map: (r) => (r.outQty == null ? '' : r.outQty) },
      { label: 'คงเหลือ', map: (r) => (r.balance == null ? '' : r.balance) },
      { label: 'ต้นทุน/หน่วย', map: (r) => (r.unitCost == null ? '' : r.unitCost) },
      { label: 'มูลค่า', map: (r) => (r.value == null ? '' : r.value) },
      { label: 'ออเดอร์', map: (r) => r.orderNumber ?? '' },
      { label: 'ลูกค้า', map: (r) => r.orderCustomer ?? '' },
      { label: 'ผู้ทำรายการ', map: (r) => r.performedBy ?? '' },
      { label: 'หมายเหตุ', map: (r) => r.notes ?? '' },
    ],
  },

  /**
   * สรุปความเคลื่อนไหวคลังวัตถุดิบ — วัตถุดิบละหนึ่งบรรทัด
   *
   * ภาพระดับคลังที่ไทม์ไลน์ละเอียดตอบไม่ได้ เพราะต้องไล่อ่านทีละบรรทัดเป็นร้อยแถว
   * กว่าจะรู้ว่าของตัวหนึ่งเดือนนี้เข้าออกรวมเท่าไร
   */
  catering_stock_summary: {
    permission: 'catering.view',
    label: 'สรุปความเคลื่อนไหวคลังวัตถุดิบ',
    requiresRange: true,
    async rows({ session, searchParams }) {
      const scope = companyScope(session, 'catering.view');
      return summariseTimeline(
        await buildStockTimeline(prisma, {
          companyIds: scope.companyId?.in ?? (scope.companyId ? [scope.companyId] : undefined),
          from: parseThaiLocal(`${searchParams.get('from')}T00:00:00`),
          to: parseThaiLocal(`${searchParams.get('to')}T23:59:59`),
          includeIdle: searchParams.get('idle') === '1',
        })
      );
    },
    columns: [
      { label: 'รหัส', map: (r) => r.sku },
      { label: 'วัตถุดิบ', map: (r) => r.name },
      { label: 'หมวด', map: (r) => r.categoryName },
      { label: 'หน่วย', map: (r) => r.unit },
      { label: 'ยอดยกมา', map: (r) => r.opening },
      { label: 'รับเข้า', map: (r) => r.received },
      { label: 'คืนจากออเดอร์', map: (r) => r.returned },
      { label: 'ปรับเพิ่ม', map: (r) => r.adjustedIn },
      { label: 'รวมเข้า', map: (r) => r.totalIn },
      { label: 'เบิกใช้ในออเดอร์', map: (r) => r.consumed },
      { label: 'ของเสีย', map: (r) => r.wasted },
      { label: 'ปรับลด', map: (r) => r.adjustedOut },
      { label: 'รวมออก', map: (r) => r.totalOut },
      { label: 'ยอดยกไป', map: (r) => r.closing },
      { label: 'มูลค่ารับเข้า', map: (r) => r.receivedValue },
      { label: 'ต้นทุนรับเข้าเฉลี่ย', map: (r) => (r.avgInCost == null ? '' : r.avgInCost) },
      { label: 'มูลค่าคงเหลือ (ประมาณ)', map: (r) => (r.closingValue == null ? '' : r.closingValue) },
      { label: 'จำนวนออเดอร์ที่เบิก', map: (r) => r.orderCount },
      { label: 'ออเดอร์', map: (r) => r.orderList },
    ],
  },

  // ---- ลงเวลาเข้างาน ----
  attendance: {
    permission: 'attendance.view',
    label: 'ลงเวลาเข้างาน',
    async rows({ session, where }) {
      return prisma.attendance.findMany({
        where: { ...ownerScope(session, 'attendance.view'), ...where },
        include: { employee: { select: { firstName: true, lastName: true, nickname: true, employeeCode: true } } },
        orderBy: [{ workDate: 'desc' }],
        take: 10000,
      });
    },
    columns: [
      { label: 'วันที่', map: (r) => formatDate(r.workDate) },
      { label: 'รหัสพนักงาน', map: (r) => r.employee?.employeeCode },
      { label: 'พนักงาน', map: (r) => nameOf(r.employee) },
      { label: 'เวลาเข้า', map: (r) => formatDateTime(r.checkInAt).split(' ')[1] ?? '' },
      { label: 'เวลาออก', map: (r) => (r.checkOutAt ? formatDateTime(r.checkOutAt).split(' ')[1] : '') },
      { label: 'ชั่วโมงทำงาน', map: (r) => (r.workedMinutes == null ? '' : formatMinutes(r.workedMinutes)) },
      { label: 'สถานะ', map: (r) => ATTENDANCE_STATUS[r.status]?.label ?? r.status },
      { label: 'สาย (นาที)', map: (r) => r.lateMinutes },
      { label: 'กลับก่อน (นาที)', map: (r) => r.earlyLeaveMinutes },
      { label: 'ระยะจากที่ทำงาน (ม.)', map: (r) => (r.checkInDistanceM == null ? '' : r.checkInDistanceM) },
      { label: 'นอกพื้นที่', map: (r) => r.checkInOutside },
      { label: 'อุปกรณ์', map: (r) => r.checkInDevice },
    ],
    dateField: 'workDate',
  },

  // ---- วันลา ----
  leave: {
    permission: 'leave.view',
    label: 'วันลา',
    async rows({ session, where }) {
      return prisma.leaveRequest.findMany({
        where: { ...ownerScope(session, 'leave.view'), ...where },
        include: {
          employee: { select: { firstName: true, lastName: true, nickname: true, employeeCode: true } },
          leaveType: { select: { nameTh: true } },
        },
        orderBy: { startDate: 'desc' },
        take: 5000,
      });
    },
    columns: [
      { label: 'รหัสพนักงาน', map: (r) => r.employee?.employeeCode },
      { label: 'พนักงาน', map: (r) => nameOf(r.employee) },
      { label: 'ประเภทการลา', map: (r) => r.leaveType?.nameTh },
      { label: 'ตั้งแต่', map: (r) => formatDate(r.startDate) },
      { label: 'ถึง', map: (r) => formatDate(r.endDate) },
      { label: 'จำนวนวัน', map: (r) => num(r.totalDays) },
      { label: 'เหตุผล', map: (r) => r.reason },
      { label: 'สถานะ', map: (r) => r.status },
    ],
    dateField: 'startDate',
  },

  // ---- ค่าล่วงเวลา ----
  overtime: {
    permission: 'overtime.view',
    label: 'ค่าล่วงเวลา',
    async rows({ session, where }) {
      return prisma.overtimeRequest.findMany({
        where: { ...ownerScope(session, 'overtime.view'), ...where },
        include: { employee: { select: { firstName: true, lastName: true, nickname: true, employeeCode: true } } },
        orderBy: { workDate: 'desc' },
        take: 5000,
      });
    },
    columns: [
      { label: 'วันที่ทำงาน', map: (r) => formatDate(r.workDate) },
      { label: 'รหัสพนักงาน', map: (r) => r.employee?.employeeCode },
      { label: 'พนักงาน', map: (r) => nameOf(r.employee) },
      { label: 'เริ่ม', map: (r) => r.startTime },
      { label: 'สิ้นสุด', map: (r) => r.endTime },
      { label: 'ชั่วโมง', map: (r) => num(r.hours) },
      { label: 'ตัวคูณ', map: (r) => num(r.multiplier) },
      { label: 'ค่าจ้าง/ชม.', map: (r) => num(r.hourlyRate) },
      { label: 'จำนวนเงิน', map: (r) => num(r.amount) },
      { label: 'รอบเงินเดือน', map: (r) => r.payrollPeriod },
      { label: 'สถานะ', map: (r) => OVERTIME_STATUS_LABEL[r.status] ?? r.status },
    ],
    dateField: 'workDate',
  },

  // ---- พนักงาน ----
  employees: {
    permission: 'employee.view',
    label: 'พนักงาน',
    async rows({ session, where }) {
      return prisma.employee.findMany({
        where: { ...employeeScope(session), isActive: true, ...where },
        include: {
          department: { select: { name: true } },
          company: { select: { code: true } },
          user: { select: { email: true, role: true } },
        },
        orderBy: [{ companyId: 'asc' }, { employeeCode: 'asc' }],
        take: 5000,
      });
    },
    columns: (session) => [
      { label: 'รหัส', map: (r) => r.employeeCode },
      { label: 'บริษัท', map: (r) => r.company?.code },
      { label: 'ชื่อ', map: (r) => r.firstName },
      { label: 'นามสกุล', map: (r) => r.lastName },
      { label: 'ชื่อเล่น', map: (r) => r.nickname },
      { label: 'ตำแหน่ง', map: (r) => r.position },
      { label: 'แผนก', map: (r) => r.department?.name },
      { label: 'ประเภทการจ้าง', map: (r) => r.employmentType },
      { label: 'วันเริ่มงาน', map: (r) => formatDate(r.hireDate) },
      { label: 'เบอร์โทร', map: (r) => asText(r.phone) },
      { label: 'อีเมลเข้าระบบ', map: (r) => r.user?.email },
      // เงินเดือนเฉพาะคนที่มีสิทธิ์ดูเงินเดือน — ไฟล์ CSV ส่งต่อกันง่ายเกินกว่าจะใส่ทุกครั้ง
      ...(can(session, 'payroll.view')
        ? [{ label: 'เงินเดือน', map: (r) => num(r.baseSalary) }]
        : []),
    ],
  },

  // ---- สลิปเงินเดือนของรอบ ----
  payroll: {
    permission: 'payroll.view',
    label: 'เงินเดือน',
    async rows({ session, searchParams }) {
      const period = searchParams.get('period') || currentPeriod();
      return prisma.payslip.findMany({
        where: {
          ...companyScope(session, 'payroll.view'),
          period: { period },
        },
        include: {
          employee: { select: { firstName: true, lastName: true, nickname: true, employeeCode: true, bankName: true } },
          period: { select: { period: true } },
        },
        orderBy: { employee: { employeeCode: 'asc' } },
        take: 5000,
      });
    },
    columns: [
      { label: 'รอบ', map: (r) => r.period?.period },
      { label: 'รหัสพนักงาน', map: (r) => r.employee?.employeeCode },
      { label: 'พนักงาน', map: (r) => `${r.employee?.firstName ?? ''} ${r.employee?.lastName ?? ''}`.trim() },
      { label: 'เงินเดือน', map: (r) => num(r.baseSalary) },
      { label: 'OT (ชม.)', map: (r) => num(r.overtimeHours) },
      { label: 'ค่า OT', map: (r) => num(r.overtimeAmount) },
      { label: 'เงินเพิ่มอื่น', map: (r) => num(r.allowanceTotal) },
      { label: 'เงินได้รวม', map: (r) => num(r.grossPay) },
      { label: 'ประกันสังคม', map: (r) => num(r.socialSecurity) },
      { label: 'ภาษีหัก ณ ที่จ่าย', map: (r) => num(r.withholdingTax) },
      { label: 'หักอื่น', map: (r) => num(r.otherDeduction) },
      { label: 'สุทธิ', map: (r) => num(r.netPay) },
      { label: 'วันที่มาทำงาน', map: (r) => r.attendanceDays },
      { label: 'มาสาย (ครั้ง)', map: (r) => r.lateCount },
      { label: 'ธนาคาร', map: (r) => r.employee?.bankName },
    ],
  },

  // ---- ทริปรถตู้ ----
  'van-trips': {
    permission: 'integration.view',
    label: 'ทริปรถตู้',
    async rows({ session, where }) {
      return prisma.vanTrip.findMany({
        where: { ...companyScope(session, 'integration.view'), ...where },
        include: {
          car: { select: { carName: true, carType: true } },
          driver: { select: { fullName: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 5000,
      });
    },
    columns: [
      { label: 'วันที่บันทึก', map: (r) => formatDate(r.createdAt) },
      { label: 'ลูกค้า', map: (r) => r.customerName },
      { label: 'ปลายทาง', map: (r) => r.destination },
      { label: 'หมวดงาน', map: (r) => r.category },
      { label: 'รถ', map: (r) => r.car?.carName },
      { label: 'คนขับ', map: (r) => r.driver?.fullName },
      { label: 'สถานะ', map: (r) => r.status },
      { label: 'ราคาที่เสนอ', map: (r) => num(r.quotedTotal) },
      { label: 'ระยะทางจริง (กม.)', map: (r) => num(r.actualDistance) },
      { label: 'ค่าน้ำมัน', map: (r) => num(r.actualFuelCost) },
      { label: 'ค่าทางด่วน', map: (r) => num(r.actualTollCost) },
      { label: 'ค่าใช้จ่ายอื่น', map: (r) => num(r.actualOtherCost) },
      { label: 'ต้นทุนรวม', map: (r) => num(r.actualTotalCost) },
      { label: 'กำไรสุทธิ', map: (r) => num(r.netProfit) },
      { label: 'วันที่ปิดงาน', map: (r) => formatDate(r.completedAt) },
    ],
    dateField: 'createdAt',
  },

  // ---- ออเดอร์หม้อโปรด ----
  'catering-orders': {
    permission: 'integration.view',
    label: 'ออเดอร์หม้อโปรด',
    async rows({ session, where }) {
      return prisma.ctrOrder.findMany({
        where: { ...companyScope(session, 'integration.view'), deletedAt: null, ...where },
        include: { customer: { select: { fullName: true, phone: true } } },
        orderBy: { createdAt: 'desc' },
        take: 5000,
      });
    },
    columns: [
      { label: 'เลขที่ออเดอร์', map: (r) => r.orderNumber },
      { label: 'วันที่รับงาน', map: (r) => formatDate(r.createdAt) },
      { label: 'วันที่จัดงาน', map: (r) => formatDate(r.eventDate) },
      { label: 'ลูกค้า', map: (r) => r.customer?.fullName },
      { label: 'เบอร์โทร', map: (r) => asText(r.customer?.phone) },
      { label: 'รายละเอียดงาน', map: (r) => r.eventDescription },
      { label: 'ยอดรวม', map: (r) => num(r.totalAmount) },
      { label: 'รับชำระแล้ว', map: (r) => num(r.paidAmount) },
      { label: 'คงค้าง', map: (r) => num(r.outstandingAmount) },
      { label: 'ต้นทุนวัตถุดิบจริง', map: (r) => num(r.actualMaterialCost) },
      { label: 'กำไรสุทธิ', map: (r) => num(r.actualNetProfit) },
    ],
    dateField: 'createdAt',
  },
};

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const type = searchParams.get('type') ?? '';
  const dataset = DATASETS[type];
  if (!dataset) {
    // บอกเฉพาะชุดที่ผู้เรียกดาวน์โหลดได้จริง — ไม่โชว์ชื่อชุดของโมดูลที่ปิดหรือไม่มีสิทธิ์
    const { session } = await authorize(request);
    const allowed = Object.keys(DATASETS).filter((k) => session && can(session, DATASETS[k].permission));
    return badRequest(`ไม่รู้จักชุดข้อมูล "${type}" — ที่มีให้: ${allowed.join(', ') || '-'}`);
  }

  const { session, response } = await authorize(request, dataset.permission);
  if (response) return response;

  try {
    // ตัวกรองที่หน้าเว็บส่งมาให้ตรงกับที่เห็นบนหน้าจอ ไม่ใช่ดาวน์โหลดทั้งฐานข้อมูลเสมอ
    const where = {};
    const company = searchParams.get('company');
    if (company && isUuid(company)) where.companyId = company;

    const from = searchParams.get('from');
    const to = searchParams.get('to');
    if (dataset.dateField && (from || to)) {
      where[dataset.dateField] = {
        ...(from ? { gte: new Date(`${from}T00:00:00.000Z`) } : {}),
        ...(to ? { lte: new Date(`${to}T23:59:59.999Z`) } : {}),
      };
    }

    // ชุดที่ต้องมีช่วงวันที่ — ไฟล์ที่ไม่มีขอบเขตเวลาไม่มีความหมายและใหญ่เกินจำเป็น
    if (dataset.requiresRange && !(from && to)) {
      return badRequest('กรุณาเลือกช่วงวันที่ก่อนดาวน์โหลด');
    }

    const rows = await dataset.rows({ session, where, searchParams });
    const columns = typeof dataset.columns === 'function' ? dataset.columns(session) : dataset.columns;
    const csv = toCsv(rows, columns);

    // บันทึกว่าใครดึงข้อมูลอะไรออกไป — ไฟล์ที่ออกจากระบบแล้วตามกลับไม่ได้
    writeAudit({
      session,
      action: 'data.export',
      entityType: 'export',
      after: { type, rows: rows.length, company: company ?? 'ตามสิทธิ์' },
      request,
    }).catch(() => {});

    return csvResponse(csv, fileNameOf(type, searchParams.get('period') ?? null));
  } catch (err) {
    console.error('[api/export GET]', err);
    return badRequest('ส่งออกข้อมูลไม่สำเร็จ');
  }
}
