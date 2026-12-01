/**
 * GET /api/search?q=... — ค้นหารวมทั้งระบบ
 *
 * ปัญหาที่แก้: เลขที่เอกสาร ชื่อลูกค้า เบอร์โทร ชื่อพนักงาน อยู่คนละหน้ากันหมด
 * คำถามอย่าง "เบอร์นี้เคยติดต่อเรื่องอะไรบ้าง" เดิมต้องเปิดทีละโมดูล
 *
 * กติกา:
 *   1. **ค้นเฉพาะสิ่งที่ผู้ใช้เปิดดูได้อยู่แล้ว** — แต่ละกลุ่มมีสิทธิ์ของตัวเอง
 *      และถูกจำกัดด้วยขอบเขตบริษัทเหมือนหน้ารายการ ผลค้นหาจึงไม่เปิดช่องให้เห็น
 *      สิ่งที่หน้าเว็บซ่อนไว้
 *   2. **กลุ่มละไม่กี่รายการ** — ตอบเร็วสำคัญกว่าตอบครบ คนพิมพ์ค้นหาต้องการ
 *      "กระโดดไปที่นั่น" ไม่ใช่รายงาน
 *   3. **ทุกผลลัพธ์มีลิงก์** — ผลที่กดไปไหนไม่ได้ไม่มีประโยชน์
 */

import { prisma } from '@/lib/db';
import { authorize } from '@/lib/session';
import { viewScope, viewOwnerScope, viewEmployeeScope } from '@/lib/company-filter';
import { can } from '@/lib/rbac';
import { ok, routeError } from '@/lib/json';
import { formatBaht } from '@/lib/thai';

const PER_GROUP = 5;

/**
 * ตัวเลขล้วนจากคำค้น — ค้นเบอร์โทรต้องเจอทั้ง 081-234-5678 และ 0812345678
 *
 * ยอมตั้งแต่ 4 หลักเพราะคนจำเบอร์ลูกค้าเป็น "ลงท้าย 5678" กันเป็นปกติ
 * ต่ำกว่านั้นจะกวาดมาทั้งฐานข้อมูลจนผลค้นหาไม่มีความหมาย
 */
function digitsOf(text) {
  const digits = String(text).replace(/\D/g, '');
  return digits.length >= 4 ? digits : null;
}

export async function GET(request) {
  const { session, response } = await authorize(request, 'dashboard.view');
  if (response) return response;

  const q = new URL(request.url).searchParams.get('q')?.trim() ?? '';
  if (q.length < 2) return ok({ groups: [], query: q });

  const like = { contains: q, mode: 'insensitive' };
  const phone = digitsOf(q);

  try {
    const tasks = [];

    // ---- เอกสารขาย ----
    if (can(session, 'sales.view')) {
      tasks.push(
        prisma.salesDocument
          .findMany({
            where: {
              ...await viewScope(session, 'sales.view'),
              deletedAt: null,
              OR: [{ docNumber: like }, { customerName: like }, ...(phone ? [{ customerPhone: { contains: phone } }] : [])],
            },
            select: { id: true, docNumber: true, customerName: true, grandTotal: true, docType: true, status: true },
            orderBy: { issueDate: 'desc' },
            take: PER_GROUP,
          })
          .then((rows) => ({
            key: 'sales',
            label: 'เอกสารขาย',
            icon: 'FileText',
            items: rows.map((r) => ({
              label: `${r.docNumber} · ${r.customerName}`,
              sub: formatBaht(r.grandTotal, { decimals: 0 }),
              href: `/sales/${r.id}`,
            })),
          }))
      );
    }

    // ---- พนักงาน ----
    if (can(session, 'employee.view')) {
      tasks.push(
        prisma.employee
          .findMany({
            where: {
              ...(await viewEmployeeScope(session)),
              isActive: true,
              OR: [
                { firstName: like },
                { lastName: like },
                { nickname: like },
                { employeeCode: like },
                ...(phone ? [{ phone: { contains: phone } }] : []),
              ],
            },
            select: { id: true, firstName: true, lastName: true, nickname: true, employeeCode: true, position: true },
            take: PER_GROUP,
          })
          .then((rows) => ({
            key: 'employees',
            label: 'พนักงาน',
            icon: 'Users',
            items: rows.map((r) => ({
              label: `${r.firstName} ${r.lastName}${r.nickname ? ` (${r.nickname})` : ''}`,
              sub: [r.employeeCode, r.position].filter(Boolean).join(' · '),
              href: `/employees/${r.id}`,
            })),
          }))
      );
    }

    // ---- คลังสินค้า ----
    if (can(session, 'inventory.view')) {
      tasks.push(
        prisma.inventoryItem
          .findMany({
            where: {
              ...await viewScope(session, 'inventory.view'),
              isActive: true,
              OR: [{ sku: like }, { name: like }, { category: like }, { location: like }],
            },
            select: { id: true, sku: true, name: true, quantity: true, unit: true },
            take: PER_GROUP,
          })
          .then((rows) => ({
            key: 'inventory',
            label: 'คลังสินค้า',
            icon: 'Package',
            items: rows.map((r) => ({
              label: `${r.sku} · ${r.name}`,
              sub: `คงเหลือ ${Number(r.quantity)} ${r.unit}`,
              href: '/inventory',
            })),
          }))
      );
    }

    // ---- งานรถตู้ ----
    if (can(session, 'integration.view')) {
      tasks.push(
        prisma.vanBooking
          .findMany({
            where: {
              ...await viewScope(session, 'integration.view'),
              OR: [
                { customerName: like },
                ...(phone ? [{ customerPhone: { contains: phone } }] : []),
                { dropoffLocation: like },
                { pickupLocation: like },
              ],
            },
            select: { id: true, customerName: true, pickupAt: true, dropoffLocation: true, status: true },
            orderBy: { pickupAt: 'desc' },
            take: PER_GROUP,
          })
          .then((rows) => ({
            key: 'van',
            label: 'งานรถตู้',
            icon: 'BusFront',
            items: rows.map((r) => ({
              label: r.customerName,
              sub: [
                new Date(r.pickupAt).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' }),
                r.dropoffLocation,
              ]
                .filter(Boolean)
                .join(' · '),
              href: '/van',
            })),
          })),

        prisma.ctrOrder
          .findMany({
            where: {
              ...await viewScope(session, 'integration.view'),
              deletedAt: null,
              OR: [
                { orderNumber: like },
                { eventDescription: like },
                { customer: { fullName: like } },
                ...(phone ? [{ customer: { phone: { contains: phone } } }] : []),
              ],
            },
            select: {
              id: true,
              orderNumber: true,
              totalAmount: true,
              customer: { select: { fullName: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: PER_GROUP,
          })
          .then((rows) => ({
            key: 'catering',
            label: 'ออเดอร์หม้อโปรด',
            icon: 'UtensilsCrossed',
            items: rows.map((r) => ({
              label: `${r.orderNumber} · ${r.customer?.fullName ?? ''}`.trim(),
              sub: formatBaht(r.totalAmount, { decimals: 0 }),
              href: '/catering',
            })),
          }))
      );
    }

    // ---- ใบขอซื้อ / เบิกจ่าย ----
    if (can(session, 'purchase.view')) {
      tasks.push(
        prisma.purchaseRequest
          .findMany({
            where: {
              ...await viewOwnerScope(session, 'purchase.view', 'requesterId'),
              deletedAt: null,
              OR: [{ prNumber: like }, { title: like }, { suggestedSupplier: like }],
            },
            select: { id: true, prNumber: true, title: true, totalAmount: true },
            orderBy: { createdAt: 'desc' },
            take: PER_GROUP,
          })
          .then((rows) => ({
            key: 'purchase',
            label: 'ใบขอซื้อ',
            icon: 'ShoppingCart',
            items: rows.map((r) => ({
              label: `${r.prNumber} · ${r.title}`,
              sub: formatBaht(r.totalAmount, { decimals: 0 }),
              href: `/purchase/${r.id}`,
            })),
          }))
      );
    }

    if (can(session, 'expense.view')) {
      tasks.push(
        prisma.expenseClaim
          .findMany({
            where: {
              ...await viewOwnerScope(session, 'expense.view'),
              OR: [{ claimNo: like }, { title: like }],
            },
            select: { id: true, claimNo: true, title: true, amount: true },
            orderBy: { claimDate: 'desc' },
            take: PER_GROUP,
          })
          .then((rows) => ({
            key: 'expense',
            label: 'เบิกจ่าย',
            icon: 'Wallet',
            items: rows.map((r) => ({
              label: `${r.claimNo} · ${r.title}`,
              sub: formatBaht(r.amount, { decimals: 0 }),
              href: `/finance/${r.id}`,
            })),
          }))
      );
    }

    // ---- โครงการเอเจนซี่ ----
    if (can(session, 'project.view')) {
      tasks.push(
        prisma.marketingProject
          .findMany({
            where: {
              ...await viewScope(session, 'project.view'),
              OR: [{ name: like }, { clientName: like }, { code: like }],
            },
            select: { id: true, code: true, name: true, clientName: true },
            take: PER_GROUP,
          })
          .then((rows) => ({
            key: 'projects',
            label: 'โครงการ',
            icon: 'Megaphone',
            items: rows.map((r) => ({
              label: `${r.code} · ${r.name}`,
              sub: r.clientName,
              href: '/projects',
            })),
          }))
      );
    }

    const groups = (await Promise.all(tasks)).filter((g) => g.items.length > 0);
    const total = groups.reduce((sum, g) => sum + g.items.length, 0);

    return ok({ query: q, groups, total });
  } catch (err) {
    return routeError('[api/search GET]', err);
  }
}
