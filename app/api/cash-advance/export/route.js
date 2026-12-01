/**
 * GET /api/cash-advance/export?status=completed&from=2026-01-01&to=2026-12-31
 *
 * ส่งออกเป็น CSV สำหรับเปิดใน Excel หรือนำเข้าโปรแกรมบัญชี
 *
 * สองเรื่องที่ต้องทำให้ถูกไม่งั้นภาษาไทยเพี้ยนใน Excel:
 *   1. นำหน้าไฟล์ด้วย BOM — ไม่งั้น Excel บนวินโดวส์อ่านเป็น ANSI แล้วได้ตัวขยะ
 *   2. ครอบทุกช่องด้วยเครื่องหมายคำพูด — ที่อยู่และหมายเหตุมีจุลภาคปนอยู่เสมอ
 *
 * ออกสองระดับ: หนึ่งแถวต่อหนึ่งรายการเบิก (สรุป) และหนึ่งแถวต่อหนึ่งบิล (ลงบัญชี)
 * ฝ่ายบัญชีต้องการแบบหลังเพราะลงรายการทีละบิลตามหมวดค่าใช้จ่าย
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { viewScope } from '@/lib/company-filter';
import { ADVANCE_STATUS, EXPENSE_CATEGORY, PAY_METHOD_LABEL, reconcile } from '@/lib/advance';
import { writeAudit } from '@/lib/audit';
import { badRequest, routeError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'advance.pay');
  if (response) return response;

  const { searchParams } = new URL(request.url);
  const status = searchParams.get('status') ?? 'completed';
  const level = searchParams.get('level') === 'summary' ? 'summary' : 'items';
  const from = searchParams.get('from');
  const to = searchParams.get('to');

  if (status !== 'all' && !ADVANCE_STATUS[status]) return badRequest('สถานะที่ขอไม่ถูกต้อง');
  for (const [label, value] of [['from', from], ['to', to]]) {
    if (value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return badRequest(`รูปแบบวันที่ ${label} ไม่ถูกต้อง (ต้องเป็น YYYY-MM-DD)`);
    }
  }

  try {
    const dateFilter = {};
    if (from) dateFilter.gte = new Date(`${from}T00:00:00.000Z`);
    if (to) dateFilter.lte = new Date(`${to}T23:59:59.999Z`);

    const advances = await prisma.cashAdvance.findMany({
      where: {
        ...await viewScope(session, 'advance.view'),
        ...(status === 'all' ? {} : { status }),
        ...(from || to ? { createdAt: dateFilter } : {}),
      },
      include: {
        requester: { select: { firstName: true, lastName: true, employeeCode: true } },
        approvedBy: { select: { fullName: true } },
        paidBy: { select: { fullName: true } },
        items: { orderBy: { spentDate: 'asc' } },
      },
      orderBy: { createdAt: 'asc' },
      take: 5000,
    });

    const csv = level === 'summary' ? summaryCsv(advances) : itemsCsv(advances);

    await writeAudit({
      session,
      action: 'advance.export',
      entityType: 'cash_advance',
      after: { status, level, rows: advances.length },
      request,
    });

    const stamp = new Date().toISOString().slice(0, 10);
    // BOM เขียนเป็นรหัสหนี (\uFEFF) ไม่ใช่ตัวอักษรจริง — BOM มองไม่เห็นในเอดิเตอร์
    // และหายไปง่ายเวลาไฟล์ถูกบันทึกซ้ำ ทำให้ Excel อ่านภาษาไทยเป็นตัวขยะโดยไม่มีใครรู้
    return new Response(`\uFEFF${csv}`, {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="cash-advance-${level}-${stamp}.csv"`,
        'cache-control': 'no-store',
      },
    });
  } catch (err) {
    return routeError('[api/cash-advance/export GET]', err);
  }
}

/** หนึ่งแถวต่อหนึ่งรายการเบิก */
function summaryCsv(advances) {
  const header = [
    'เลขที่รายการ', 'ผู้เบิก', 'รหัสพนักงาน', 'วัตถุประสงค์', 'สถานะ',
    'ยอดที่เบิก', 'ใช้จ่ายจริง', 'ส่วนต่าง', 'ลักษณะส่วนต่าง',
    'วันที่ขอ', 'วันที่อนุมัติ', 'วันที่โอนเงิน', 'วิธีโอน', 'เลขอ้างอิง',
    'กำหนดเคลียร์', 'วันที่ปิดรายการ', 'จำนวนบิล',
  ];

  const rows = advances.map((a) => {
    const r = reconcile(a);
    return [
      a.requestNo,
      `${a.requester?.firstName ?? ''} ${a.requester?.lastName ?? ''}`.trim(),
      a.requester?.employeeCode ?? '',
      a.purpose,
      ADVANCE_STATUS[a.status]?.label ?? a.status,
      money(a.requestedAmount),
      money(a.spentAmount),
      money(Math.abs(r.difference)),
      r.kind === 'match' ? 'ตรงพอดี' : r.label,
      date(a.createdAt),
      date(a.approvedAt),
      date(a.paidAt),
      PAY_METHOD_LABEL[a.paidMethod] ?? '',
      a.paidRef ?? '',
      date(a.clearingDueAt),
      date(a.completedAt),
      a.items.length,
    ];
  });

  return toCsv([header, ...rows]);
}

/** หนึ่งแถวต่อหนึ่งบิล — รูปแบบที่ฝ่ายบัญชีใช้ลงรายการ */
function itemsCsv(advances) {
  const header = [
    'เลขที่รายการ', 'ผู้เบิก', 'รหัสพนักงาน', 'สถานะรายการ',
    'วันที่ในบิล', 'หมวดค่าใช้จ่าย', 'รายการ', 'ผู้ขาย', 'เลขที่ใบกำกับภาษี',
    'จำนวนเงิน', 'หมายเหตุ',
  ];

  const rows = advances.flatMap((a) =>
    a.items.map((i) => [
      a.requestNo,
      `${a.requester?.firstName ?? ''} ${a.requester?.lastName ?? ''}`.trim(),
      a.requester?.employeeCode ?? '',
      ADVANCE_STATUS[a.status]?.label ?? a.status,
      date(i.spentDate),
      EXPENSE_CATEGORY[i.category]?.label ?? i.category,
      i.title,
      i.vendorName ?? '',
      i.taxInvoiceNo ?? '',
      money(i.amount),
      i.note ?? '',
    ])
  );

  return toCsv([header, ...rows]);
}

function toCsv(rows) {
  // \r\n เพราะ Excel บนวินโดวส์ตัดบรรทัดแบบนี้ ส่วน \n เดี่ยวทำให้บางเวอร์ชันรวมบรรทัด
  return rows.map((r) => r.map(cell).join(',')).join('\r\n');
}

function cell(value) {
  const text = String(value ?? '').replace(/"/g, '""');
  return `"${text}"`;
}

/** ตัวเลขเปล่า ไม่ใส่คั่นหลักพัน — Excel จะได้อ่านเป็นตัวเลข ไม่ใช่ข้อความ */
function money(value) {
  return Number(value ?? 0).toFixed(2);
}

function date(value) {
  if (!value) return '';
  return new Date(value).toISOString().slice(0, 10);
}
