/**
 * Sidebar navigation.
 *
 * Each item names the permission that reveals it, so the menu is generated from
 * the same matrix the API enforces (lib/rbac.js) — an employee never sees a
 * link that would 403, and adding a permission automatically adds the nav entry
 * for the roles that hold it.
 *
 * Icons are lucide-react names, resolved in components/Sidebar.js; keeping this
 * file free of JSX lets both server and client code import it.
 */

export const NAV_SECTIONS = [
  {
    label: null,
    items: [
      { href: '/', label: 'หน้าแรก', icon: 'LayoutDashboard', permission: 'dashboard.view', exact: true },
      // ผู้ช่วย AI อยู่ลำดับสองเพราะเป็นหน้าที่เปิดบ่อยรองจากหน้าแรก
      // ไม่ได้จัดกลุ่มตามหมวดงานเหมือนเมนูอื่น จึงวางไว้บนสุดคู่กับหน้าแรก
      { href: '/ai', label: 'ผู้ช่วย AI', icon: 'Sparkles', permission: 'ai.use' },
      { href: '/calendar', label: 'ปฏิทิน', icon: 'CalendarDays', permission: 'calendar.view' },
      // ทุกเรื่องที่ค้างให้อนุมัติในที่เดียว (ใบเสนอราคา PR เบิกจ่าย ทดรอง ลา OT) — ตัวเลข = จำนวนที่ค้าง
      { href: '/approvals', label: 'รออนุมัติ', icon: 'BellRing', permission: 'approvals.inbox' },
    ],
  },
  // ธุรกิจอยู่เหนือ "งานของฉัน" — สายธุรกิจคือสิ่งที่บริษัททำเงิน คนที่ดูแลธุรกิจ
  // เปิดเมนูกลุ่มนี้ทั้งวัน ส่วนงานส่วนตัว (ลา OT เบิกจ่าย) เปิดเป็นครั้งคราว
  // ร้าน STY — งานหลักของระบบนี้ จึงอยู่บนสุดของกลุ่มธุรกิจ
  {
    label: 'ร้านค้า',
    items: [
      { href: '/pos', label: 'ขายหน้าร้าน (POS)', icon: 'ShoppingBasket', permission: 'pos.sell' },
      { href: '/products', label: 'สินค้า / บาร์โค้ด', icon: 'ScanBarcode', permission: 'product.view' },
      { href: '/purchases', label: 'รับสินค้า / เจ้าหนี้', icon: 'PackagePlus', permission: 'receiving.view' },
      { href: '/stock-count', label: 'นับสต็อก', icon: 'ClipboardCheck', permission: 'stock.count' },
      { href: '/partners', label: 'ลูกค้า / ผู้จำหน่าย', icon: 'Contact', permission: 'partner.view' },
      // ลูกค้าแจ้งเคลมจาก QR บนใบเสร็จ — คนหน้าร้านเป็นคนประสานเคลม จึงเปิดให้ pos.sell ด้วย
      { href: '/warranty-claims', label: 'แจ้งเคลมสินค้า', icon: 'ShieldAlert', permission: 'sales.view', also: ['pos.sell'] },
    ],
  },
  {
    label: 'ธุรกิจ',
    items: [
      { href: '/videos', label: 'ฝ่ายตัดต่อ', icon: 'Clapperboard', permission: 'video.view' },
      { href: '/venue', label: 'สถานที่ให้เช่า', icon: 'Building2', permission: 'venue.view' },
      { href: '/projects', label: 'เอเจนซี่การตลาด', icon: 'Megaphone', permission: 'project.view' },
      { href: '/content-ai', label: 'AI คอนเทนต์ TikTok', icon: 'Sparkles', permission: 'content.ai' },
      { href: '/inventory', label: 'คลังสินค้า', icon: 'Package', permission: 'inventory.view' },
      // สองธุรกิจนี้แยกสิทธิ์กัน คนขับรถตู้จึงเห็นเฉพาะเมนูรถตู้ ไม่เห็นหม้อโปรด
      { href: '/van', label: 'รถตู้ (thenext vip)', icon: 'BusFront', permission: 'van.view', also: ['van.jobs'] },
      { href: '/catering', label: 'หม้อโปรด', icon: 'UtensilsCrossed', permission: 'catering.view' },
      { href: '/film', label: 'ฟิล์มดอทคอม', icon: 'SunDim', permission: 'film.view', also: ['film.jobs'] },
    ],
  },
  // ขายอยู่เหนือ "งานของฉัน" ด้วยเหตุผลเดียวกับกลุ่มธุรกิจ — ใบเสนอราคาคือต้นทาง
  // ของงานทุกสายธุรกิจ คนขายเปิดกลุ่มนี้ทั้งวัน ส่วนงานส่วนตัวเปิดเป็นครั้งคราว
  {
    label: 'ขายและเอกสาร',
    items: [
      { href: '/sales/quotations', label: 'ใบเสนอราคา', icon: 'FileText', permission: 'sales.view' },
      { href: '/sales/billing', label: 'ใบแจ้งหนี้', icon: 'FileSpreadsheet', permission: 'sales.view' },
      { href: '/sales/invoices', label: 'ใบเสร็จ / ใบกำกับภาษี', icon: 'ReceiptText', permission: 'sales.view' },
      // ใช้สิทธิ์เดียวกับเงินเดือน เพราะรายงานรวมยอดเงินเดือนทั้งบริษัทเข้าไปด้วย
      { href: '/financial', label: 'ภาพรวมการเงิน', icon: 'ChartNoAxesCombined', permission: 'payroll.view' },
      // สิทธิ์เดียวกับภาพรวมการเงิน เพราะเป็นการตีความตัวเลขชุดเดียวกัน
      { href: '/insights', label: 'วิเคราะห์ธุรกิจ', icon: 'BrainCircuit', permission: 'payroll.view' },
    ],
  },
  // กลุ่มแยกของผู้ตรวจบัญชี — บัญชี auditor เห็นเมนูอื่นแบบอ่านอย่างเดียวกระจายอยู่
  // หลายกลุ่ม หน้านี้รวมทุกอย่างที่ต้องใช้ตอนปิดงบไว้ที่เดียว
  {
    label: 'บัญชี',
    items: [
      { href: '/tax-report', label: 'รายงานภาษีซื้อ-ขาย', icon: 'Receipt', permission: 'tax.report' },
      { href: '/accounting', label: 'ผู้ตรวจบัญชี', icon: 'FileSearch', permission: 'accounting.view' },
    ],
  },
  {
    label: 'งานของฉัน',
    items: [
      // อยู่บนสุดของกลุ่มเพราะเป็นสิ่งแรกที่ทุกคนทำในแต่ละวัน
      // ลงเวลาด้วยเครื่องสแกนนิ้ว — หน้านี้ใช้ดูประวัติเวลาเข้างาน (และนำเข้าไฟล์จากเครื่องสำหรับฝ่ายบุคคล)
      { href: '/attendance', label: 'เวลาเข้างาน', icon: 'Fingerprint', permission: 'attendance.view', also: ['attendance.checkIn'] },
      { href: '/leave', label: 'วันลา', icon: 'Palmtree', permission: 'leave.view' },
      { href: '/overtime', label: 'เบิก OT + เบี้ยเลี้ยง', icon: 'Timer', permission: 'overtime.view' },
      { href: '/finance', label: 'เบิกจ่าย', icon: 'Wallet', permission: 'expense.view' },
      { href: '/cash-advance', label: 'เงินทดรองจ่าย', icon: 'HandCoins', permission: 'advance.view' },
      { href: '/purchase', label: 'ใบขอซื้อ (PR)', icon: 'ShoppingCart', permission: 'purchase.view' },
      { href: '/documents', label: 'เอกสาร', icon: 'FolderOpen', permission: 'document.view' },
    ],
  },
  {
    label: 'จัดการ',
    items: [
      { href: '/employees', label: 'พนักงาน', icon: 'Users', permission: 'employee.view' },
      // ใช้ payslip.viewOwn ซึ่งทุกคนมี — พนักงานทั่วไปเข้าไปเห็นสลิปของตัวเองอย่างเดียว
      // ส่วนผู้ดูแลเห็นรายการรอบทั้งบริษัท หน้าเดียวกันแยกตามสิทธิ์ข้างใน
      // `also` เผื่อบทบาทที่ไม่มีสลิปของตัวเอง (ผู้ตรวจบัญชี) แต่ต้องดูรอบเงินเดือนได้
      { href: '/payroll', label: 'เงินเดือน', icon: 'Banknote', permission: 'payslip.viewOwn', also: ['payroll.view'] },
      { href: '/commission', label: 'ค่าคอมมิชชั่น', icon: 'BadgePercent', permission: 'commission.view' },
      { href: '/wht', label: 'ทะเบียน 50 ทวิ', icon: 'FileBadge', permission: 'wht.view' },
      { href: '/contracts', label: 'สัญญา', icon: 'FileSignature', permission: 'contract.view', also: ['contract.manage', 'film.jobs'] },
      { href: '/holidays', label: 'วันหยุดประจำปี', icon: 'CalendarCheck', permission: 'holiday.manage' },
      { href: '/settings/company', label: 'ข้อมูลบริษัท + VAT', icon: 'BadgeCheck', permission: 'company.profile.view' },
      { href: '/settings/notifications', label: 'ระบบแจ้งเตือน', icon: 'BellRing', permission: 'notification.manage' },
      { href: '/settings', label: 'ตั้งค่าระบบ', icon: 'Settings', permission: 'settings.manage', exact: true },
      { href: '/audit', label: 'บันทึกการใช้งาน', icon: 'ScrollText', permission: 'audit.view' },
    ],
  },
];

/**
 * หน้าที่ไม่มีในเมนู แต่ต้องคุมสิทธิ์เหมือนกัน — prefix -> permission
 *
 * เมนูมีแค่หน้ารายการ ส่วนหน้ารายละเอียด/หน้าสร้างใหม่ที่อยู่ใต้มันไม่มีในเมนู
 * ตารางนี้จึงเติมช่องว่างให้ด่านหน้า (proxy.js) กันได้ครบทั้งสาย เช่น /sales/new
 * กับ /sales/<id>/print ต้องใช้สิทธิ์เดียวกับ /sales/quotations
 */
/** /sales/<uuid> และ /sales/<uuid>/print — ไม่รวม /edit */
const SALES_DOC_PAGE = /^\/sales\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\/print)?\/?$/i;

const EXTRA_PAGE_GUARDS = [
  ['/sales', 'sales.view'],
  ['/settings', 'settings.manage'],
];

/**
 * สิทธิ์ที่ต้องมีจึงจะเปิดหน้านี้ได้ — คืน null ถ้าเป็นหน้าที่ไม่ได้คุมด้วยเมนู
 *
 * ใช้ prefix ที่ยาวที่สุดที่ตรง เพื่อให้หน้าเฉพาะทางชนะหน้ากว้าง เช่น
 * /settings/notifications ใช้ notification.manage ไม่ใช่ settings.manage ของ /settings
 *
 * ตัวนี้คือสิ่งที่ทำให้ "เมนูซ่อนลิงก์" กับ "เปิด URL ตรง ๆ ไม่ได้" เป็นเรื่องเดียวกัน
 * — เดิมด่านหน้าใช้รายชื่อ prefix ที่เขียนมือไว้ หน้าใหม่อย่าง /financial /van
 * /catering จึงหลุดให้พนักงานทั่วไปเปิดดูได้ทั้งที่เมนูซ่อนไว้แล้ว
 */
export function permissionForPath(pathname) {
  // หน้าดู/พิมพ์บิลรายใบ — พนักงานขายหน้าร้านเปิดบิล POS ที่เพิ่งออกได้ (หน้าเองกันใบที่ไม่ใช่ POS)
  if (SALES_DOC_PAGE.test(pathname)) return ['sales.view', 'pos.sell'];
  let best = null;
  const consider = (href, permissions, exact) => {
    const hit = exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
    if (hit && (!best || href.length > best.href.length)) best = { href, permissions };
  };

  for (const section of NAV_SECTIONS) {
    for (const item of section.items) {
      consider(item.href, [item.permission, ...(item.also ?? [])], item.exact);
    }
  }
  for (const [href, permission] of EXTRA_PAGE_GUARDS) consider(href, [permission], false);

  // คืนเป็นรายการ — บางหน้าเข้าได้ด้วยสิทธิ์ตัวใดตัวหนึ่ง (เช่น /payroll)
  return best?.permissions ?? null;
}

/**
 * Sections with the items this user cannot see removed, and empties dropped.
 *
 * `subject` คือ session ทั้งก้อน (ไม่ใช่แค่ role) เพื่อให้เมนูสะท้อนสิทธิ์รายบุคคล
 * ที่เขียนทับไว้ — เมนูที่เห็นจึงตรงกับที่ API อนุญาตจริงเสมอ
 */
export function visibleNav(subject, can) {
  return NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter(
      (item) => can(subject, item.permission) || (item.also ?? []).some((p) => can(subject, p))
    ),
  })).filter((section) => section.items.length > 0);
}

/** Longest matching nav href, used for the page heading and active state. */
export function matchNav(pathname) {
  let best = null;
  for (const section of NAV_SECTIONS) {
    for (const item of section.items) {
      const hit = item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`);
      if (hit && (!best || item.href.length > best.href.length)) best = item;
    }
  }
  return best;
}
