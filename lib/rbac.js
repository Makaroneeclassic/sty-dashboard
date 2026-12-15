/**
 * RBAC — Role-Based Access Control
 *
 * The permission matrix is a direct transcription of §3.2 of the design
 * document. Keeping it in one table (rather than sprinkling `role === 'admin'`
 * checks through the routes) means a permission change is a one-line edit and
 * the UI and the API can never drift apart: the sidebar hides what `can()`
 * denies, and the route handler rejects it with the same call.
 *
 * Scope values:
 *   'all'  — every company (ทุกบริษัทในเครือ)
 *   'own'  — the caller's own company
 *   'self' — only the caller's own records
 *   false  — denied
 *
 * ตารางนี้เป็นแค่**ค่าตั้งต้นของตำแหน่ง** ขอบเขตที่ใช้จริงมาจาก scopeOf() ซึ่งรวม
 * สิทธิ์รายบุคคลที่ตั้งไว้ที่แท็บ "บัญชีและสิทธิ์" ของพนักงานคนนั้นแล้ว — ปลายทาง
 * จึงต้องถาม scopeOf()/crossCompany() เสมอ ห้ามเช็ค `role === 'management'` ตรง ๆ
 * ไม่งั้นค่าที่ผู้ดูแลตั้งไว้จะไม่มีผลอะไรเลย
 */

export const ROLES = {
  owner: { key: 'owner', labelTh: 'เจ้าของระบบ', labelEn: 'Owner', rank: 4 },
  management: { key: 'management', labelTh: 'บริหาร', labelEn: 'Management', rank: 3 },
  admin: { key: 'admin', labelTh: 'แอดมิน', labelEn: 'Admin', rank: 2 },
  employee: { key: 'employee', labelTh: 'พนักงานบริษัท', labelEn: 'Employee', rank: 1 },
  /**
   * ผู้ตรวจบัญชี — บัญชีสำหรับบุคคลภายนอกที่เข้ามาตรวจเอกสารตามรอบ
   *
   * ตั้งใจให้ **อ่านอย่างเดียว**: ตารางสิทธิ์ด้านล่างไม่มีคีย์ auditor ในแถวที่เป็น
   * การสร้าง/แก้/อนุมัติ/ลบเลยสักแถว และ scopeOf() คืน false เมื่อไม่เจอคีย์ของ role
   * นั้น — สิทธิ์เขียนจึงถูกปิดโดยค่าเริ่มต้น ไม่ใช่โดยการไล่ปิดทีละอัน
   * (ถ้าเพิ่มฟีเจอร์ใหม่พรุ่งนี้แล้วลืมคิดถึง auditor ผลคือ "เข้าไม่ได้" ไม่ใช่ "เข้าได้หมด")
   * ข้อยกเว้นเดียวคือ accounting.statement.upload — อัปโหลดสเตทเม้นธนาคารในห้องผู้ตรวจ
   */
  auditor: { key: 'auditor', labelTh: 'ผู้ตรวจบัญชี', labelEn: 'Auditor', rank: 1, readOnly: true },
};

/**
 * permission -> { owner, management, admin, employee }
 *
 * `owner` is the account holder: it inherits everything management can do and
 * additionally owns system-level settings and role assignment. Rather than
 * repeating `all` on every row, rows may omit `owner` — scopeOf() falls back to
 * management's scope, widened to 'all'. Only rows where owner differs from that
 * default spell it out.
 */
export const PERMISSIONS = {
  // Dashboard
  'dashboard.view': { management: 'all', admin: 'own', employee: 'self' , auditor: 'own' },

  // ปฏิทิน + วันหยุด
  'calendar.view': { management: 'all', admin: 'own', employee: 'own' , auditor: 'own' },
  'holiday.manage': { management: 'all', admin: 'own', employee: false },

  // วันลา
  'leave.request.self': { management: 'self', admin: 'self', employee: 'self' },
  'leave.view': { management: 'all', admin: 'own', employee: 'self' , auditor: 'own' },
  'leave.approve': { management: 'all', admin: 'own', employee: false },
  'leave.manualEntry': { management: 'all', admin: 'own', employee: false }, // กรอก/แก้ไขวันลาของผู้อื่น
  'leave.balance.adjust': { management: 'all', admin: 'own', employee: false },

  // ลงเวลาเข้างาน — ทุกคนลงเวลาของตัวเอง หัวหน้าดูของทีม
  'attendance.checkIn': { management: 'self', admin: 'self', employee: 'self' },
  'attendance.view': { management: 'all', admin: 'own', employee: 'self' , auditor: 'own' },
  /// แก้ไข/ลบรายการลงเวลาของผู้อื่น (ลืมกด ระบบล่ม ฯลฯ)
  'attendance.manage': { management: 'all', admin: 'own', employee: false },

  // พนักงาน + คำเชิญ
  'employee.view': { management: 'all', admin: 'own', employee: 'self' , auditor: 'own' },
  'employee.manage': { management: 'all', admin: 'own', employee: false },
  /**
   * เพิ่มพนักงานใหม่เข้าระบบ — แยกจาก employee.manage โดยตั้งใจ
   *
   * ฝ่ายบุคคลที่รับคนเข้าใหม่ต้องเพิ่มรายชื่อได้ แต่ไม่จำเป็นต้องแก้เงินเดือนหรือ
   * จัดการบัญชีผู้ใช้ของคนทั้งบริษัท — สองอย่างนี้เป็นคนละความไว้วางใจกัน
   *
   * ค่าตั้งต้นเท่ากับ employee.manage เพื่อไม่ให้ใครเสียสิทธิ์ที่เคยมี
   */
  'employee.create': { management: 'all', admin: 'own', employee: false },
  'invitation.send': { management: 'all', admin: 'own', employee: false },
  /// ข้อมูลส่วนตัว (ที่อยู่ วันเกิด ผู้ติดต่อฉุกเฉิน) — พนักงานดู/แก้ของตัวเองได้
  'employee.personal.view': { management: 'all', admin: 'own', employee: 'self' },
  /**
   * ดูเลขบัตรประชาชน / เลขบัญชีธนาคาร แบบเต็ม (ไม่ปิดบัง)
   *
   * แยกจาก employee.personal.view เพราะการ "เปิดดูโปรไฟล์" กับการ "ขอดูเลขจริง"
   * เป็นคนละระดับความไว้วางใจ — ข้อมูลพวกนี้เอาไปเปิดบัญชีหรือสวมรอยได้ คนที่ดูแล
   * ทะเบียนพนักงานทั่วไปจึงไม่จำเป็นต้องเห็น ส่วนพนักงานเห็นของตัวเองได้ (เป็นข้อมูลของเขาเอง)
   */
  'employee.sensitive.view': { management: 'all', admin: 'own', employee: 'self' },
  'employee.personal.edit': { management: 'all', admin: 'own', employee: 'self' },
  /// เอกสารส่วนตัวของพนักงาน (สำเนาบัตร ทะเบียนบ้าน วุฒิ สัญญาจ้าง)
  'employee.document.view': { management: 'all', admin: 'own', employee: 'self' },
  'employee.document.upload': { management: 'all', admin: 'own', employee: 'self' },
  'employee.document.delete': { management: 'all', admin: 'own', employee: false },

  // เอกสารขาย — ใบเสนอราคา / ใบแจ้งหนี้ / ใบเสร็จ / ใบกำกับภาษี
  'sales.view': { management: 'all', admin: 'own', employee: false , auditor: 'own' },
  'sales.create': { management: 'all', admin: 'own', employee: false },
  'sales.edit': { management: 'all', admin: 'own', employee: false },
  'sales.issue': { management: 'all', admin: 'own', employee: false }, // ออกเลขที่เอกสารจริง
  'sales.share': { management: 'all', admin: 'own', employee: false },
  'sales.void': { management: 'all', admin: false, employee: false },  // ยกเลิกใบที่ออกแล้ว
  // เมนู "รออนุมัติ" (รวมทุกเรื่องที่ค้างตัดสินใจ) — เจ้าของกับแอดมิน · ในหน้าเห็นเฉพาะหมวดที่ตัวเองอนุมัติได้
  'approvals.inbox': { owner: 'all', management: false, admin: 'own', employee: false },
  // อนุมัติใบเสนอราคา/ใบแจ้งหนี้ (ประทับลายเซ็นผู้มีอำนาจ) — ทุกใบต้องผ่านก่อนส่งลูกค้า (lib/sales-approval.js)
  'sales.approve': { management: 'all', admin: false, employee: false },

  // ค่าคอมมิชชั่นเซล — พนักงานขายเห็นค่าคอมของตัวเอง · ตั้งเรท/บันทึกจ่ายคนนอกเฉพาะผู้บริหาร
  'commission.view': { management: 'all', admin: 'own', employee: 'self', auditor: 'own' },
  'commission.manage': { management: 'all', admin: false, employee: false },

  // ฟิล์มดอทคอม — เครื่องคำนวณราคาใช้ได้ทุกคนที่ขายงานฟิล์ม · ตั้งต้นทุน/แพ็กเกจเฉพาะผู้ดูแล
  'film.view': { management: 'all', admin: 'own', employee: false },
  'film.manage': { management: 'all', admin: false, employee: false },
  // เปิด/แก้ใบงานติดตั้ง ปิดงาน และรับเคลมรับประกัน — งานของฝ่ายประสานงาน/หัวหน้าช่าง
  'film.jobs': { management: 'all', admin: 'own', employee: false },

  // ดูสัญญาที่ออก/เซ็นแล้ว (สัญญาช่าง · ใบส่งมอบงาน · สัญญาเซลฟรีแลนซ์) — อ่านอย่างเดียว
  'contract.view': { management: 'all', admin: 'own', employee: false },
  // แบบสัญญาของแต่ละธุรกิจ — ข้อความทางกฎหมาย แก้ได้เฉพาะผู้บริหาร · ลงนามฝั่งบริษัทด้วยสิทธิ์นี้
  'contract.manage': { management: 'all', admin: false, employee: false },

  // หนังสือรับรองการหักภาษี ณ ที่จ่าย (50 ทวิ) — ทะเบียนเปิดดูได้ทั้งฝ่ายบัญชีและผู้ตรวจบัญชี
  'wht.view': { management: 'all', admin: 'own', employee: false, auditor: 'own' },
  'wht.issue': { management: 'all', admin: 'own', employee: false },

  // AI คอนเทนต์ TikTok — ทีมการตลาดใช้ (ตั้งให้รายคนได้) · เรียก AI มีค่าใช้จ่ายจึงไม่เปิดให้ทุกคน
  'content.ai': { management: 'all', admin: 'own', employee: false },

  // ตั้งค่าหัวบริษัท + VAT
  'company.profile.view': { management: 'all', admin: 'own', employee: false , auditor: 'own' },
  'company.profile.edit': { management: 'all', admin: 'own', employee: false },
  /// เพิ่ม/ลบบริษัท และเปลี่ยน role ของผู้ใช้ — เจ้าของระบบเท่านั้น
  'company.manage': { owner: 'all', management: false, admin: false, employee: false },
  'user.role.assign': { owner: 'all', management: false, admin: false, employee: false },

  // การเงิน — เบิกจ่าย (ออกเงินไปก่อน แล้วเบิกคืน)
  'expense.create': { management: 'self', admin: 'self', employee: 'self' },
  'expense.view': { management: 'all', admin: 'own', employee: 'self' , auditor: 'own' },
  'expense.approve': { management: 'all', admin: 'own', employee: false },

  // เงินทดรองจ่าย (บริษัทโอนให้ก่อน แล้วกลับมาเคลียร์บิล)
  // แยก approve กับ pay ออกจากกันตามข้อกำหนด: หัวหน้างานอนุมัติ ฝ่ายการเงินโอนเงิน
  // บริษัทเล็กที่คนเดียวทำทั้งสองอย่างก็ยังทำงานได้ แต่ประวัติบันทึกแยกว่าใครทำขั้นไหน
  'advance.create': { management: 'self', admin: 'self', employee: 'self' },
  'advance.view': { management: 'all', admin: 'own', employee: 'self' , auditor: 'own' },
  'advance.approve': { owner: 'all', management: 'all', admin: 'own', employee: false },
  /**
   * ตรวจบิลทีละใบ — แยกจาก advance.approve โดยตั้งใจ
   *
   * การไล่ดูบิลทีละใบว่าหลักฐานใช้ได้ไหมเป็นงานประจำของฝ่ายบัญชี ส่วนการอนุมัติ
   * ปิดยอดทั้งก้อนเป็นการตัดสินใจของหัวหน้า — ถ้าผูกไว้ด้วยกัน คนตรวจบิลจะต้อง
   * ได้สิทธิ์อนุมัติทั้งรายการไปด้วย ซึ่งกว้างเกินหน้าที่
   */
  'advance.review': { owner: 'all', management: 'all', admin: 'own', employee: false },
  'advance.pay': { owner: 'all', management: 'all', admin: 'own', employee: false },

  // ค่าล่วงเวลา (OT) — พนักงานยื่นเอง แอดมินยืนยันก่อนเข้ารอบเงินเดือน
  'overtime.request': { management: 'self', admin: 'self', employee: 'self' },
  'overtime.view': { management: 'all', admin: 'own', employee: 'self' , auditor: 'own' },
  'overtime.approve': { management: 'all', admin: 'own', employee: false },
  'overtime.entryForOthers': { management: 'all', admin: 'own', employee: false },

  // ใบขอซื้อ (PR) — ทุกคนขอได้ อนุมัติได้เฉพาะแอดมินและเจ้าของระบบ
  'purchase.create': { management: 'self', admin: 'self', employee: 'self' },
  'purchase.view': { management: 'all', admin: 'own', employee: 'self' , auditor: 'own' },
  'purchase.approve': { owner: 'all', management: 'all', admin: 'own', employee: false },
  /// ถอนอนุมัติใบที่อนุมัติไปแล้ว — ต้องระบุเหตุผลเสมอ
  'purchase.revert': { owner: 'all', management: 'all', admin: 'own', employee: false },

  // เงินเดือน — ยอดเงินของทุกคน จึงจำกัดกว่าโมดูลอื่น
  'payroll.view': { management: 'all', admin: 'own', employee: false , auditor: 'own' },
  'payroll.run': { management: 'all', admin: 'own', employee: false },
  'payroll.lock': { management: 'all', admin: false, employee: false },
  /// พนักงานเปิดดูสลิปของตัวเองได้
  'payslip.viewOwn': { management: 'self', admin: 'self', employee: 'self' },

  // ฝ่ายตัดต่อ — employee ต้องอยู่แผนกที่ isVideoTeam จึงจะอัปโหลดได้ (ดู canUploadVideo)
  'video.view': { management: 'all', admin: 'own', employee: 'self' , auditor: 'own' },
  'video.upload': { management: 'own', admin: 'own', employee: 'self' },
  'video.performance.record': { management: 'own', admin: 'own', employee: 'self' },
  'video.score': { management: 'all', admin: 'own', employee: false },
  'video.manage': { management: 'all', admin: 'own', employee: false },

  // เอกสาร
  'document.view': { management: 'all', admin: 'own', employee: 'self' , auditor: 'own' },
  'document.upload': { management: 'own', admin: 'own', employee: 'self' },
  'document.manage': { management: 'all', admin: 'own', employee: false },

  // โมดูลธุรกิจ
  'venue.view': { management: 'all', admin: 'own', employee: 'own' , auditor: 'own' },
  'venue.manage': { management: 'all', admin: 'own', employee: false },
  'project.view': { management: 'all', admin: 'own', employee: 'own' , auditor: 'own' },
  'project.manage': { management: 'all', admin: 'own', employee: false },
  'inventory.view': { management: 'all', admin: 'own', employee: 'own' , auditor: 'own' },
  'inventory.manage': { management: 'all', admin: 'own', employee: false },

  // ---- ร้านค้า STY (ข้อมูลจาก ProMaxx) ----
  // พนักงานหน้าร้านต้องค้นสินค้าและยิงบาร์โค้ดดูราคาได้ แต่แก้ราคา/ต้นทุนไม่ได้
  'product.view': { management: 'all', admin: 'own', employee: 'own', auditor: 'own' },
  'product.manage': { management: 'all', admin: 'own', employee: false },
  /** เห็นต้นทุนสินค้า — แยกจาก product.view เพราะพนักงานขายไม่ควรเห็นกำไรต่อชิ้น */
  'product.cost.view': { management: 'all', admin: 'own', employee: false, auditor: 'own' },
  /** ขายหน้าร้าน — ออกใบเสร็จ/ใบกำกับภาษี/ขายเชื่อ ตัดสต็อก พิมพ์สลิป */
  'pos.sell': { management: 'all', admin: 'own', employee: 'own' },
  /** รับคืนสินค้า — ออกใบลดหนี้ คืนเงิน/หักยอดค้าง และรับของกลับเข้าคลัง */
  'pos.refund': { management: 'all', admin: 'own', employee: false },
  /** ดูเอกสารรับสินค้าและยอดค้างจ่ายผู้จำหน่าย */
  'receiving.view': { management: 'all', admin: 'own', employee: false, auditor: 'own' },
  /** บันทึกรับสินค้าจากผู้จำหน่าย (สต็อกเข้า + คิดต้นทุนเฉลี่ย) และยกเลิกใบรับ */
  'receiving.manage': { management: 'all', admin: 'own', employee: false },
  /** บันทึกจ่ายเงินผู้จำหน่าย */
  'payable.pay': { management: 'all', admin: 'own', employee: false },
  /** รายงานภาษีขาย/ภาษีซื้อรายเดือน (ประกอบ ภ.พ.30) */
  'tax.report': { management: 'all', admin: 'own', employee: false, auditor: 'own' },
  /** ยิงนับสต็อกในรอบนับที่เปิดอยู่ — การบันทึกยอดเข้าคลังยังต้องใช้ inventory.manage */
  'stock.count': { management: 'all', admin: 'own', employee: 'own' },
  'partner.view': { management: 'all', admin: 'own', employee: 'own', auditor: 'own' },
  'partner.manage': { management: 'all', admin: 'own', employee: false },

  // ---- รถตู้ (thenext vip) ----
  //
  // แยกละเอียดกว่าโมดูลอื่นเพราะคนที่ใช้หน้านี้มีสองกลุ่มที่ต้องเห็นไม่เท่ากัน:
  // คนขับต้องรับงาน–ปิดงานได้แต่ไม่ควรเห็นรายได้และต้นทุนของบริษัท ส่วนแอดมิน
  // ดูแลรถ คนขับ ลูกค้า และตัวเลขทั้งหมด — ให้สิทธิ์เป็นก้อนเดียวจะแยกสองกลุ่มนี้ไม่ได้
  'van.view': { management: 'all', admin: 'own', employee: false, auditor: 'own' },
  'van.jobs': { management: 'all', admin: 'own', employee: false },
  'van.revenue': { management: 'all', admin: 'own', employee: false, auditor: 'own' },
  'van.manage': { management: 'all', admin: 'own', employee: false },

  // ---- หม้อโปรด ----
  'catering.view': { management: 'all', admin: 'own', employee: false, auditor: 'own' },
  'catering.manage': { management: 'all', admin: 'own', employee: false },

  /**
   * สิทธิ์รวมของเดิม — ยังใช้ได้กับหน้าที่อ่านข้อมูลทั้งสองธุรกิจพร้อมกัน
   * (ค้นหาทั้งระบบ · ส่งออกข้อมูล · บริบทของผู้ช่วย AI) ส่วนหน้าและ API ของแต่ละ
   * ธุรกิจย้ายไปใช้สิทธิ์เฉพาะของตัวเองแล้ว
   */
  'integration.view': { management: 'all', admin: 'own', employee: false , auditor: 'own' },
  'integration.manage': { management: 'all', admin: 'own', employee: false },

  // AI + ตั้งค่า
  'ai.use': { management: 'all', admin: 'own', employee: 'self' },
  'notification.manage': { management: 'all', admin: 'own', employee: false },
  'settings.manage': { management: 'all', admin: 'own', employee: false },
  'audit.view': { management: 'all', admin: 'own', employee: false , auditor: 'own' },
  /**
   * ห้องผู้ตรวจบัญชี (/accounting) — สรุปบัญชีและดาวน์โหลดเอกสารทั้งชุดตามช่วงเวลา
   *
   * เป็นด่านเข้าหน้าเท่านั้น ข้อมูลแต่ละหมวดยังเช็คสิทธิ์ของหมวดนั้นซ้ำ
   * (sales.view · expense.view · payroll.view …) — ให้สิทธิ์นี้คนเดียวไม่ได้ทำให้
   * เห็นเงินเดือนถ้าไม่มี payroll.view อยู่แล้ว
   */
  'accounting.view': { management: 'all', admin: 'own', employee: false, auditor: 'own' },
  /**
   * อัปโหลด/ลบสเตทเม้นธนาคารประจำเดือนที่ห้องผู้ตรวจบัญชี
   *
   * เป็นสิทธิ์เขียนแถวเดียวที่ผู้ตรวจบัญชีได้ — ตั้งใจ: สเตทเม้นมักได้มาจากผู้ตรวจเอง
   * (ขอจากธนาคารตอนปิดงบ) และไม่ได้แก้ข้อมูลปฏิบัติการของบริษัทแม้แต่แถวเดียว
   */
  'accounting.statement.upload': { management: 'all', admin: 'own', employee: false, auditor: 'own' },
};

/**
 * โมดูลที่ปิดไว้ในระบบนี้ (ร้าน STY ใช้แค่ร้านขายสินค้า + งานหลังบ้านกลาง)
 *
 * ปิดที่นี่จุดเดียวแล้วเมนู (lib/nav.js) ด่านหน้า (proxy.js) และ API ปฏิเสธพร้อมกัน
 * เพราะทุกที่ถาม scopeOf() ตัวเดียวกัน — โค้ดของโมดูลยังอยู่ครบ เปิดคืนได้ด้วยการลบ
 * prefix ออกจากรายการนี้ สิทธิ์รายบุคคลที่ grant ไว้ก็เปิดโมดูลเหล่านี้ไม่ได้
 */
export const DISABLED_PERMISSION_PREFIXES = [
  'van.', // รถตู้
  'catering.', // หม้อโปรด (ปิ่นโต)
  'video.', // ฝ่ายตัดต่อ
  'venue.', // สถานที่ให้เช่า
  'project.', // เอเจนซี่การตลาด
  'film.', // ฟิล์มดอทคอม
  'content.ai', // AI คอนเทนต์ TikTok
  'integration.', // ข้อมูลรวมรถตู้ + หม้อโปรด
  // ร้าน STY ลงเวลาด้วยเครื่องสแกนนิ้ว ZKTeco LX50 เท่านั้น (นำเข้าไฟล์ที่หน้าลงเวลา) —
  // ปิดการกดลงเวลาผ่านเว็บ เพราะวันที่มีรายการจากเว็บ ระบบจะข้ามข้อมูลจากเครื่องสแกนของวันนั้น
  'attendance.checkIn',
];

export function isDisabledPermission(permission) {
  return DISABLED_PERMISSION_PREFIXES.some((p) => permission === p || permission.startsWith(p));
}

/** ลำดับความกว้างของขอบเขต ใช้เทียบว่าอันไหนกว้างกว่ากัน */
const SCOPE_RANK = { self: 1, own: 2, all: 3 };

/**
 * ขอบเขตตามตาราง role ล้วน ๆ ยังไม่รวมสิทธิ์รายบุคคล
 *
 * `owner` falls back to management's entry widened to 'all' when the row does
 * not name it, so a new permission is automatically granted to the account
 * holder without having to remember to add the column.
 */
export function roleScopeOf(role, permission) {
  const row = PERMISSIONS[permission];
  if (!row) return false;
  if (isDisabledPermission(permission)) return false;

  if (role === 'owner' && !(role in row)) {
    const inherited = row.management;
    if (inherited === false || inherited === undefined) return false;
    return inherited === 'self' ? 'self' : 'all';
  }

  return row[role] ?? false;
}

/**
 * ขอบเขตที่ใช้จริง = ตาราง role + สิทธิ์รายบุคคลที่เขียนทับ
 *
 * รับได้ทั้ง session object และสตริง role:
 *   scopeOf(session, 'payroll.view')   ← รวมสิทธิ์รายบุคคลด้วย (ใช้แบบนี้เสมอเมื่อมี session)
 *   scopeOf('admin', 'payroll.view')   ← ตาราง role อย่างเดียว (ใช้ตอนอยากรู้ค่าตั้งต้นของ role)
 *
 * กติกาการทับ:
 *   deny  ตัดสิทธิ์ทิ้งเสมอ ชนะทั้ง grant และตาราง role — การตัดสิทธิ์ต้องเด็ดขาด
 *   grant ให้ขอบเขต**ที่กว้างกว่า**ระหว่างของเดิมกับที่ระบุ ไม่ทำให้สิทธิ์เดิมแคบลง
 *         (อยากให้แคบลงต้องใช้ deny แล้ว grant ใหม่ ซึ่งเห็นเจตนาชัดกว่า)
 *
 * เจ้าของระบบไม่ถูก deny — ไม่งั้นแอดมินคนหนึ่งตัดสิทธิ์เจ้าของแล้วล็อกทุกคนออกจาก
 * หน้าจัดการสิทธิ์ได้ ซึ่งไม่มีทางกู้คืนจากใน UI
 */
export function scopeOf(subject, permission) {
  const isSession = subject != null && typeof subject === 'object';
  const role = isSession ? subject.role : subject;
  const base = roleScopeOf(role, permission);

  if (!isSession) return base;

  if (isDisabledPermission(permission)) return false;
  const override = subject.perms?.[permission];
  if (override === undefined) return base;
  if (role === 'owner') return base;

  // false = deny
  if (override === false) return false;

  if (base === false) return override;
  return SCOPE_RANK[override] > SCOPE_RANK[base] ? override : base;
}

/** ถือสิทธิ์นี้อยู่หรือไม่ — รับได้ทั้ง session และสตริง role เหมือน scopeOf */
export function can(subject, permission) {
  return scopeOf(subject, permission) !== false;
}

/**
 * แปลงแถวจากตาราง user_permissions เป็น map สำหรับใส่ใน session claims
 * ค่าเป็น scope ('all'|'own'|'self') สำหรับ grant และ false สำหรับ deny
 */
export function permissionMap(rows = []) {
  const out = {};
  for (const row of rows) {
    if (!PERMISSIONS[row.permission]) continue; // สิทธิ์ที่ถูกลบออกจากระบบแล้ว
    out[row.permission] = row.effect === 'deny' ? false : (row.scope ?? 'own');
  }
  return out;
}

/**
 * จัดสิทธิ์เป็นหมวดสำหรับหน้าจอกำหนดสิทธิ์รายบุคคล
 * เรียงตามลำดับที่คนอ่านเข้าใจ ไม่ใช่ตามตัวอักษรของคีย์
 */
export const PERMISSION_GROUPS = [
  {
    key: 'core',
    label: 'ทั่วไป',
    items: ['dashboard.view', 'calendar.view', 'approvals.inbox', 'ai.use'],
  },
  {
    key: 'leave',
    label: 'วันลาและวันหยุด',
    items: ['leave.view', 'leave.approve', 'leave.manualEntry', 'leave.balance.adjust', 'holiday.manage'],
  },
  {
    key: 'people',
    label: 'พนักงาน',
    items: [
      'employee.view',
      'employee.create',
      'employee.manage',
      'employee.sensitive.view',
      'invitation.send',
      'employee.document.view',
      'employee.document.upload',
      'employee.document.delete',
      'attendance.view',
      'attendance.manage',
    ],
  },
  {
    key: 'money',
    label: 'การเงิน',
    items: [
      'expense.view',
      'expense.approve',
      'advance.view',
      'advance.approve',
      'advance.review',
      'advance.pay',
      'purchase.view',
      'purchase.approve',
      'purchase.revert',
      'overtime.view',
      'overtime.approve',
      'payroll.view',
      'payroll.run',
      'payroll.lock',
    ],
  },
  {
    key: 'sales',
    label: 'เอกสารขาย',
    items: ['sales.view', 'sales.create', 'sales.edit', 'sales.issue', 'sales.share', 'sales.void', 'sales.approve', 'commission.view', 'commission.manage'],
  },
  {
    key: 'business',
    label: 'โมดูลธุรกิจ',
    items: [
      'video.view',
      'video.upload',
      'video.score',
      'video.manage',
      'venue.view',
      'venue.manage',
      'film.view',
      'film.jobs',
      'film.manage',
      'project.view',
      'project.manage',
      'content.ai',
      'inventory.view',
      'inventory.manage',
      'document.view',
      'document.upload',
      'document.manage',
    ],
  },
  {
    key: 'shop',
    label: 'ร้านค้า (สินค้า · คู่ค้า)',
    items: ['pos.sell', 'pos.refund', 'receiving.view', 'receiving.manage', 'payable.pay', 'stock.count', 'product.view', 'product.manage', 'product.cost.view', 'partner.view', 'partner.manage'],
  },
  {
    key: 'contracts_tax',
    label: 'สัญญา และ 50 ทวิ',
    items: ['contract.view', 'contract.manage', 'wht.view', 'wht.issue'],
  },
  {
    key: 'van',
    label: 'รถตู้ (thenext vip)',
    items: ['van.view', 'van.jobs', 'van.revenue', 'van.manage'],
  },
  {
    key: 'catering',
    label: 'หม้อโปรด',
    items: ['catering.view', 'catering.manage'],
  },
  {
    key: 'admin',
    label: 'ตั้งค่าและตรวจสอบ',
    items: [
      'company.profile.view',
      'company.profile.edit',
      'notification.manage',
      'settings.manage',
      'audit.view',
      'accounting.view',
      'accounting.statement.upload',
      'tax.report',
    ],
  },
]
  // โมดูลที่ปิดไว้ไม่ต้องโผล่ในหน้าตั้งสิทธิ์ — ตั้งไปก็ไม่มีผล (ดู DISABLED_PERMISSION_PREFIXES)
  .map((g) => ({ ...g, items: g.items.filter((p) => !isDisabledPermission(p)) }))
  .filter((g) => g.items.length > 0);

/** คำอธิบายสิทธิ์เป็นภาษาคน สำหรับหน้าจอกำหนดสิทธิ์ */
export const PERMISSION_LABELS = {
  'dashboard.view': 'ดูหน้าแรกและ KPI',
  'calendar.view': 'ดูปฏิทินรวม',
  'ai.use': 'ใช้ผู้ช่วย AI',
  'leave.view': 'ดูใบลา',
  'leave.approve': 'อนุมัติใบลา',
  'leave.manualEntry': 'กรอกใบลาแทนคนอื่น',
  'leave.balance.adjust': 'ปรับยอดวันลาคงเหลือ',
  'holiday.manage': 'จัดการวันหยุดประจำปี',
  'employee.view': 'ดูข้อมูลพนักงาน',
  'employee.create': 'เพิ่มพนักงานใหม่เข้าระบบ',
  'employee.manage': 'แก้ข้อมูลพนักงานและจัดการบัญชี',
  'employee.sensitive.view': 'ดูเลขบัตรประชาชน/เลขบัญชีแบบเต็ม',
  'invitation.send': 'ส่งคำเชิญเข้าระบบ',
  'employee.document.view': 'ดูเอกสารส่วนตัวของพนักงาน',
  'employee.document.upload': 'อัปโหลดเอกสารส่วนตัว',
  'employee.document.delete': 'ลบเอกสารส่วนตัว',
  'attendance.checkIn': 'ลงเวลาเข้างานของตัวเอง',
  'attendance.view': 'ดูประวัติการเข้างาน',
  'attendance.manage': 'แก้ไขรายการลงเวลาของผู้อื่น',
  'expense.view': 'ดูใบเบิกจ่าย',
  'expense.approve': 'อนุมัติและจ่ายเงินใบเบิกจ่าย',
  'advance.view': 'ดูเงินทดรองจ่าย',
  'advance.approve': 'อนุมัติการเบิกและปิดยอดเงินทดรอง',
  'advance.review': 'ตรวจบิลเคลียร์รายใบ (ผ่าน / ไม่ผ่าน)',
  'advance.pay': 'โอนเงินทดรองและกระทบยอด',
  'purchase.view': 'ดูใบขอซื้อ',
  'purchase.approve': 'อนุมัติใบขอซื้อ',
  'purchase.revert': 'ถอนอนุมัติใบขอซื้อ',
  'overtime.view': 'ดูใบเบิก OT',
  'overtime.approve': 'ตรวจใบเบิก OT — แก้เวลา/ชั่วโมงและยืนยัน',
  'payroll.view': 'ดูเงินเดือน',
  'payroll.run': 'คำนวณรอบเงินเดือน',
  'payroll.lock': 'ปิดรอบเงินเดือน',
  'sales.view': 'ดูเอกสารขาย',
  'sales.create': 'ออกเอกสารขาย (ใบเสนอราคา · ใบเสร็จ/ใบกำกับภาษี)',
  'sales.edit': 'แก้เอกสารขาย',
  'sales.issue': 'ออกเลขที่เอกสารจริง',
  'sales.share': 'สร้างลิงก์ให้ลูกค้าเซ็น',
  'sales.void': 'ยกเลิกเอกสารที่ออกแล้ว',
  'sales.approve': 'อนุมัติใบเสนอราคา / ใบแจ้งหนี้ (ประทับลายเซ็นผู้มีอำนาจ)',
  'approvals.inbox': 'เมนู "รออนุมัติ" — รวมทุกเรื่องที่ค้างให้อนุมัติ',
  'commission.view': 'ดูค่าคอมมิชชั่นเซล',
  'film.view': 'ใช้เครื่องคำนวณราคาฟิล์ม · ออกใบประเมิน',
  'film.manage': 'ตั้งต้นทุนฟิล์ม แพ็กเกจ และราคาคู่แข่ง',
  'film.jobs': 'เปิดใบงานติดตั้งฟิล์ม ปิดงาน รับเคลม และออกสัญญา/ใบส่งมอบให้เซ็น',
  'contract.view': 'ดูสัญญาที่ออกและเซ็นแล้ว (หน้าสัญญา)',
  'contract.manage': 'แก้แบบสัญญาของแต่ละธุรกิจ · ลงนามฝั่งบริษัท',
  'wht.view': 'ดูทะเบียน 50 ทวิ',
  'content.ai': 'ใช้ AI คอนเทนต์ TikTok (ตั้งค่าธุรกิจ สร้างรายงาน)',
  'wht.issue': 'ออก/ยกเลิกหนังสือรับรองการหักภาษี ณ ที่จ่าย (50 ทวิ)',
  'commission.manage': 'ตั้งเรทค่าคอม · เพิ่มเซล · บันทึกจ่ายเซลภายนอก',
  'video.view': 'ดูคลิป',
  'video.upload': 'อัปโหลดคลิป',
  'video.score': 'ให้คะแนนผลงาน',
  'video.manage': 'ดูภาพรวมฝ่ายตัดต่อและวิเคราะห์ด้วย AI',
  'venue.view': 'ดูสถานที่และการจอง',
  'venue.manage': 'เพิ่มสถานที่และรับจอง',
  'project.view': 'ดูโครงการเอเจนซี่',
  'project.manage': 'สร้างและแก้โครงการ',
  'inventory.view': 'ดูคลังสินค้า',
  'inventory.manage': 'บันทึกของเข้า–ออกคลัง',
  'pos.sell': 'ขายหน้าร้าน — ออกบิล ตัดสต็อก พิมพ์สลิป',
  'stock.count': 'ยิงนับสต็อกในรอบนับที่เปิดอยู่',
  'tax.report': 'ดู/ดาวน์โหลดรายงานภาษีขาย-ภาษีซื้อรายเดือน',
  'pos.refund': 'รับคืนสินค้า — ออกใบลดหนี้ คืนเงิน',
  'receiving.view': 'ดูใบรับสินค้าและยอดค้างจ่ายผู้จำหน่าย',
  'receiving.manage': 'บันทึก/ยกเลิกใบรับสินค้าจากผู้จำหน่าย',
  'payable.pay': 'บันทึกจ่ายเงินผู้จำหน่าย',
  'product.view': 'ดูสินค้าและค้นด้วยบาร์โค้ด',
  'product.manage': 'เพิ่ม/แก้สินค้า ราคาขาย และบาร์โค้ด',
  'product.cost.view': 'เห็นต้นทุนสินค้า',
  'partner.view': 'ดูลูกค้าและผู้จำหน่าย',
  'partner.manage': 'เพิ่ม/แก้ลูกค้าและผู้จำหน่าย',
  'van.view': 'เปิดหน้ารถตู้',
  'van.jobs': 'รับงาน–ปิดงานรถตู้ (สำหรับคนขับ)',
  'van.revenue': 'เห็นรายได้และกำไรของรถตู้',
  'van.manage': 'จัดการรถ คนขับ ลูกค้า และทริป',
  'catering.view': 'เปิดหน้าหม้อโปรด',
  'catering.manage': 'จัดการออเดอร์ เมนู และคลังวัตถุดิบ',
  'integration.view': 'ดูข้อมูลรถตู้และหม้อโปรดรวมกัน (ค้นหา · ส่งออก · ผู้ช่วย AI)',
  'document.view': 'ดูเอกสารของบริษัท',
  'document.upload': 'อัปโหลดเอกสาร',
  'document.manage': 'แก้และลบเอกสารของผู้อื่น',
  'company.profile.view': 'ดูข้อมูลบริษัทและ VAT',
  'company.profile.edit': 'แก้ข้อมูลบริษัทและ VAT',
  'notification.manage': 'ตั้งค่าแจ้งเตือน LINE',
  'settings.manage': 'ตั้งค่าระบบ',
  'audit.view': 'ดูบันทึกการใช้งาน',
  'accounting.view': 'ห้องผู้ตรวจบัญชี — สรุปบัญชีและดาวน์โหลดเอกสารทั้งชุด',
  'accounting.statement.upload': 'อัปโหลดและลบสเตทเม้นธนาคารประจำเดือน',
};

/**
 * ความหมายของขอบเขต "ทุกบริษัท" ในสิทธิ์ที่ความต่างมีผลจริงจัง
 *
 * ป้ายว่า "ทุกบริษัท" เฉย ๆ ไม่พอ — คนตั้งสิทธิ์ต้องรู้ว่ากดแล้วคนนั้นทำอะไรได้เพิ่ม
 * ตรงไหน โดยเฉพาะเอกสารขายซึ่งกระทบเลขที่เอกสารและภาษีของอีกนิติบุคคลหนึ่ง
 */
export const PERMISSION_SCOPE_NOTES = {
  'sales.view': 'ทุกบริษัท = เปิดดูเอกสารขายของทุกบริษัทในเครือได้',
  'sales.create':
    'ทุกบริษัท = เลือกออกใบเสนอราคาและใบเสร็จ/ใบกำกับภาษีในนามบริษัทไหนก็ได้ในเครือ',
  'sales.edit': 'ทุกบริษัท = แก้ใบเสนอราคาของทุกบริษัทในเครือได้',
  'sales.issue': 'ทุกบริษัท = ออกเลขที่เอกสารจริงและรับชำระให้ทุกบริษัทในเครือได้',
  'accounting.view':
    'ทุกบริษัท = เห็นสรุปบัญชี เอกสาร และสเตทเม้นของทุกบริษัทในเครือในห้องผู้ตรวจบัญชี (เฉพาะหมวดที่มีสิทธิ์ดู เช่นเงินเดือนต้องมีสิทธิ์ดูเงินเดือน) · หน้าอื่นยังเห็นตามสิทธิ์เดิม',
  'accounting.statement.upload': 'ทุกบริษัท = อัปโหลดและลบสเตทเม้นธนาคารให้ทุกบริษัทในเครือได้',
};

export const SCOPE_LABELS = {
  all: 'ทุกบริษัท',
  own: 'บริษัทตัวเอง',
  self: 'เฉพาะของตัวเอง',
};

/**
 * Video upload has an extra condition the matrix cannot express: a plain
 * employee may upload only if their department is flagged as the video team
 * (§3.2 "อัปโหลดวิดีโอ … ✅ เฉพาะฝ่ายตัดต่อ").
 */
export function canUploadVideo(session) {
  if (!session) return false;
  if (session.role === 'management' || session.role === 'admin') return true;
  return session.role === 'employee' && session.isVideoTeam === true;
}

/** true when the role sees every company, not just its own. */
export function isCrossCompany(role) {
  return role === 'management';
}

export function roleLabel(role) {
  return ROLES[role]?.labelTh ?? role;
}
