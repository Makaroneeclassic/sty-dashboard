import { redirect } from 'next/navigation';
import AppShell from '@/components/AppShell';
import { getSession } from '@/lib/session';
import { visibleNav } from '@/lib/nav';
import { can, roleLabel, scopeOf } from '@/lib/rbac';
import { photoUrl } from '@/lib/photos';
import { currentCompanyView } from '@/lib/company-filter';
import { serialise } from '@/lib/json';
import { prisma } from '@/lib/db';
import { AWAITING_APPROVAL_WHERE } from '@/lib/sales-approval';
import { autoApproveSmallDocs } from '@/lib/sales-auto-approve';
import { approvalCount } from '@/lib/approval-inbox';

export const dynamic = 'force-dynamic';

/**
 * Authenticated frame. Middleware has already rejected anonymous requests; the
 * redirect here is the belt-and-braces case where the cookie expires between
 * the middleware check and this render.
 */
export default async function AppLayout({ children }) {
  const session = await getSession();
  if (!session) redirect('/login');

  // ส่ง session ทั้งก้อน ไม่ใช่แค่ role — เมนูจึงสะท้อนสิทธิ์รายบุคคลที่เขียนทับไว้
  // ตรงกับที่ API จะอนุญาตจริง ไม่มีเมนูที่กดแล้วเจอ 403
  let sections = visibleNav(session, can);

  /**
   * ตัวเลขบนเมนู "แจ้งเคลมสินค้า" = เคลมใหม่ที่ยังไม่มีใครรับเรื่อง
   * ลูกค้าแจ้งเคลมได้แม้ร้านไม่ได้ผูก LINE ไว้ — ตัวเลขนี้คือทางที่พนักงานรู้ว่ามีเรื่องเข้ามา
   */
  try {
    if (can(session, 'sales.view') || can(session, 'pos.sell')) {
      const allCompanies = scopeOf(session, 'sales.view') === 'all' || scopeOf(session, 'pos.sell') === 'all';
      const newClaims = await prisma.warrantyClaim.count({
        where: { status: 'new', ...(allCompanies ? {} : { companyId: session.companyId }) },
      });
      if (newClaims > 0) {
        sections = sections.map((sec) => ({
          ...sec,
          items: sec.items.map((it) => (it.href === '/warranty-claims' ? { ...it, badge: newClaims } : it)),
        }));
      }
    }
  } catch {
    // ตารางยังไม่ถูกสร้าง หรืออ่านไม่ได้ — ตัวเลขบนเมนูไม่คุ้มกับการทำให้ทุกหน้าเปิดไม่ได้
  }

  /**
   * ตัวเลขบนเมนู "ใบเสนอราคา" / "ใบแจ้งหนี้" = ใบที่รออนุมัติ — เห็นเฉพาะคนที่อนุมัติได้
   * ทุกใบต้องผ่านเจ้าของ/ผู้บริหารก่อนส่งลูกค้า ถ้าไม่มีตัวเลขนี้ ใบจะค้างโดยไม่มีใครรู้
   */
  try {
    if (can(session, 'sales.approve')) {
      const allCompanies = scopeOf(session, 'sales.approve') === 'all';
      // ใบยอดไม่เกินวงเงินที่ค้างอยู่ → อนุมัติให้เองก่อนนับ (ส่วนใหญ่ไม่มีอะไรให้ทำ — คิวรีเดียว)
      await autoApproveSmallDocs(allCompanies ? {} : { companyId: session.companyId }).catch(() => 0);
      const rows = await prisma.salesDocument.groupBy({
        by: ['docType'],
        where: { ...AWAITING_APPROVAL_WHERE, deletedAt: null, ...(allCompanies ? {} : { companyId: session.companyId }) },
        _count: { _all: true },
      });
      const byType = Object.fromEntries(rows.map((r) => [r.docType, r._count._all]));
      const hrefCount = { '/sales/quotations': byType.quotation ?? 0, '/sales/billing': byType.invoice ?? 0 };
      sections = sections.map((sec) => ({
        ...sec,
        items: sec.items.map((it) => (hrefCount[it.href] > 0 ? { ...it, badge: hrefCount[it.href] } : it)),
      }));
    }
  } catch {
    // ตัวเลขบนเมนูไม่คุ้มกับการทำให้ทุกหน้าเปิดไม่ได้
  }

  // ตัวเลขบนเมนู "รออนุมัติ" — รวมทุกหมวดที่คนนี้อนุมัติได้ (lib/approval-inbox.js)
  try {
    if (can(session, 'approvals.inbox')) {
      const n = await approvalCount(session);
      if (n > 0) {
        sections = sections.map((sec) => ({
          ...sec,
          items: sec.items.map((it) => (it.href === '/approvals' ? { ...it, badge: n } : it)),
        }));
      }
    }
  } catch {
    // ตัวเลขบนเมนูไม่คุ้มกับการทำให้ทุกหน้าเปิดไม่ได้
  }

  // The bell counts what this user can actually act on: approvers see their
  // queue, everyone else sees their own requests still awaiting a decision.
  let pendingCount = 0;
  try {
    pendingCount = await prisma.leaveRequest.count({
      where: can(session, 'leave.approve')
        ? {
            status: 'pending',
            ...(session.role === 'management' || session.role === 'owner' ? {} : { companyId: session.companyId }),
          }
        : {
            status: 'pending',
            // uuid ที่ไม่มีวันตรงกับแถวไหน — สตริงธรรมดาทำให้ PostgreSQL ปฏิเสธทั้ง query
            employeeId: session.employeeId ?? '00000000-0000-0000-0000-000000000000',
          },
    });
  } catch {
    pendingCount = 0; // a dashboard badge is never worth a 500
  }

  /**
   * โลโก้และชื่อบริษัทที่ขึ้นมุมซ้ายบน — อ่านจากโปรไฟล์บริษัท ไม่ได้เก็บใน session
   * เพราะ session มีอายุเป็นชั่วโมง เปลี่ยนแล้วต้องเห็นทันที ไม่ใช่รอเข้าระบบใหม่
   *
   * ชื่อบริษัทเคยอ่านจาก session.companyName ซึ่งถูกฝังไว้ใน token ตอนล็อกอิน —
   * เปลี่ยนชื่อบริษัทแล้วคนที่ยังไม่ออกจากระบบจะเห็นชื่อเก่าค้างอยู่ทั้งระบบ
   */
  let companyLogoUrl = null;
  let companyName = session.companyName;
  try {
    const company = await prisma.company.findUnique({
      where: { id: session.companyId },
      select: { logoKey: true, name: true },
    });
    companyLogoUrl = photoUrl(company?.logoKey);
    if (company?.name) companyName = company.name;
  } catch {
    companyLogoUrl = null; // โลโก้ไม่คุ้มกับการทำให้ทั้งระบบเปิดไม่ได้
  }

  /**
   * บริษัทที่เลือกได้และที่กำลังดูอยู่ — ตัดสินที่เซิร์ฟเวอร์เหมือนเมนู
   *
   * คืนรายการว่างให้คนที่ scope พาไปบริษัทเดียวอยู่แล้ว ตัวเลือกจึงเงียบไปเอง
   * ไม่ต้องให้คอมโพเนนต์ฝั่งเบราว์เซอร์รู้จักตาราง RBAC
   */
  /**
   * ตัวเลือกบนแถบบนต้องขึ้นให้ทุกคนที่คุกกี้บริษัทมีผลกับเขา ไม่ใช่เฉพาะคนที่เห็น
   * หน้าแรกข้ามบริษัท — พนักงานที่ได้สิทธิ์รายบุคคลระดับ "ทุกบริษัท" แค่บางเรื่อง
   * (เช่นเงินเดือน/OT) เลือกบริษัทจากช่องในหน้าเงินเดือนแล้วคุกกี้ไปกรองหน้า OT ต่อ
   * โดยไม่มีตัวเลือกให้เห็นหรือเปลี่ยนกลับ หน้าจึงว่างเปล่าแบบหาสาเหตุไม่เจอ
   */
  const viewPermission =
    scopeOf(session, 'dashboard.view') === 'all'
      ? 'dashboard.view'
      : (Object.keys(session.perms ?? {}).find((p) => scopeOf(session, p) === 'all') ?? 'dashboard.view');

  let companyView = { companies: [], companyId: null };
  try {
    companyView = await currentCompanyView(session, viewPermission);
  } catch {
    companyView = { companies: [], companyId: null }; // ตัวเลือกบริษัทไม่คุ้มกับการทำให้ทุกหน้าเปิดไม่ได้
  }

  const viewing = companyView.companies.find((c) => c.id === companyView.companyId) ?? null;

  const user = {
    id: session.sub,
    name: session.name,
    email: session.email,
    role: session.role,
    roleLabel: roleLabel(session.role),
    companyName,
    companyLogoUrl,
    // ชื่อที่ขึ้นใต้ชื่อหน้า: บริษัทที่ "เลือกดูอยู่" ไม่ใช่บริษัทที่บัญชีผูกไว้ —
    // ผู้บริหารที่เลือกดูทั้งเครืออ่านป้ายชื่อบริษัทเดียวเป็นขอบเขตของตัวเลขผิด
    viewingLabel:
      companyView.companies.length > 1
        ? (viewing?.name ?? `ทุกบริษัทในเครือ (${companyView.companies.length} บริษัท)`)
        : companyName,
  };

  return (
    <AppShell
      user={user}
      sections={sections}
      pendingCount={pendingCount}
      companies={serialise(companyView.companies)}
      companyId={companyView.companyId}
    >
      {children}
    </AppShell>
  );
}
