/**
 * Server-side session + authorisation helpers.
 *
 * Two layers guard the API, the same split the van system uses:
 *   1. proxy.js     — deny-by-default perimeter; a new route is protected the
 *      moment it is created, not when someone remembers to add a guard.
 *   2. these helpers — role, permission and tenant checks inside each handler.
 *
 * Never take a companyId or employeeId from the request body to decide who the
 * caller is. Read it off the session.
 */

import { cookies } from 'next/headers';
import { AUTH_COOKIE, verifyAccessToken } from './auth';
import { can, scopeOf, canUploadVideo } from './rbac';
import { unauthorized, forbidden } from './json';

/** Session claims for a Server Component / Server Action, or null. */
export async function getSession() {
  const store = await cookies();
  const token = store.get(AUTH_COOKIE)?.value;
  return verifyAccessToken(token);
}

/** Session claims for a Route Handler, or null. */
export async function getSessionFromRequest(request) {
  const token = request.cookies?.get(AUTH_COOKIE)?.value;
  return verifyAccessToken(token);
}

/**
 * Resolve the session and check a permission in one step.
 *
 *   const { session, response } = await authorize(request, 'leave.approve');
 *   if (response) return response;
 *
 * @returns {{session: object|null, response: import('next/server').NextResponse|null}}
 */
export async function authorize(request, permission) {
  const session = await getSessionFromRequest(request);
  if (!session) return { session: null, response: unauthorized() };
  // ส่ง session ทั้งก้อน ไม่ใช่แค่ role — สิทธิ์รายบุคคลที่เขียนทับอยู่ใน claims
  if (permission && !can(session, permission)) {
    return { session, response: forbidden() };
  }
  return { session, response: null };
}

/**
 * Prisma `where` fragment that confines a query to the companies this session
 * may see. Management gets `{}` (all companies); everyone else is pinned to
 * their own. Spread it into every list query that touches tenant data.
 */
export function companyScope(session, permission = 'dashboard.view') {
  const scope = scopeOf(session, permission);
  if (scope === 'all') return {};
  return { companyId: session.companyId };
}

/**
 * uuid ที่ถูกรูปแบบแต่ไม่มีวันตรงกับแถวไหน ใช้แทน "ไม่ให้เห็นอะไรเลย"
 * (uuid v4 ต้องมีเลข 4 ขึ้นต้นกลุ่มที่สาม ค่าศูนย์ล้วนจึงไม่ถูกสร้างขึ้นเองได้)
 */
const NO_SUCH_ID = '00000000-0000-0000-0000-000000000000';

/**
 * ขอบเขตสำหรับ "ตารางพนักงาน" โดยเฉพาะ
 *
 * companyScope() แยกแค่ 'all' กับที่เหลือ — ที่เหลือทั้งหมดถูกตีเป็น "ทั้งบริษัท"
 * ซึ่งถูกสำหรับ 'own' แต่ผิดสำหรับ 'self' ผลคือพนักงานทั่วไป (employee.view = 'self')
 * เห็นรายชื่อพนักงานทั้งบริษัทได้ ทั้งในหน้ารายชื่อ ช่องค้นหา และไฟล์ที่ดาวน์โหลดออกไป
 *
 * ตารางพนักงานต่างจากตารางอื่นตรงที่ "ของตัวเอง" คือแถวที่ id ตรงกับ employeeId
 * ของคนเรียก ไม่ใช่คอลัมน์ employeeId เหมือนใบลาหรือใบเบิก จึงต้องมีตัวแยกต่างหาก
 */
export function employeeScope(session, permission = 'employee.view') {
  const scope = scopeOf(session, permission);
  if (scope === 'all') return {};
  if (scope === 'self') {
    // ไม่มีแถวพนักงานผูกอยู่ = ไม่มี "ของตัวเอง" ให้เห็น ไม่ใช่เห็นทั้งบริษัท
    return { id: session.employeeId ?? NO_SUCH_ID };
  }
  return { companyId: session.companyId };
}

/**
 * Prisma `where` fragment for employee-owned records (leave, expenses, videos).
 * An `employee` scope sees only their own rows; admin sees their company's;
 * management sees everything.
 *
 * @param {string} ownerField column holding the employee id, e.g. 'employeeId'
 */
export function ownerScope(session, permission, ownerField = 'employeeId') {
  const scope = scopeOf(session, permission);
  if (scope === 'all') return {};
  if (scope === 'own') return { companyId: session.companyId };
  // 'self' — pin to the caller's own employee record. A session with no employee
  // row can own nothing, so match an id that cannot exist rather than everything.
  // ต้องเป็น uuid ที่ถูกรูปแบบ: PostgreSQL ปฏิเสธสตริงอย่าง '__none__' ตั้งแต่ชั้น
  // ไดรเวอร์ ทำให้ทั้ง query พังเป็น 500 แทนที่จะคืนรายการว่างอย่างที่ตั้งใจ
  return {
    companyId: session.companyId,
    [ownerField]: session.employeeId ?? NO_SUCH_ID,
  };
}

/**
 * ผู้ใช้คนนี้ทำงานข้ามบริษัทในเรื่องนี้ได้ไหม
 *
 * เดิมทุกหน้าเช็คด้วย `role === 'owner' || role === 'management'` ซึ่งแปลว่า
 * "ข้ามบริษัทได้" ผูกติดกับตำแหน่ง ไม่ใช่กับสิทธิ์ — ตั้งสิทธิ์รายบุคคลเป็น
 * "ทุกบริษัท" ที่หน้าบัญชีและสิทธิ์ไปก็ไม่มีผลอะไร เพราะโค้ดไม่เคยอ่านค่านั้น
 *
 * ตัวนี้อ่านจากขอบเขตจริงของสิทธิ์นั้น ๆ (รวมสิทธิ์รายบุคคลที่เขียนทับตาราง role
 * แล้ว) หน้าบัญชีและสิทธิ์จึงมีผลจริง และยังคุมได้ละเอียดกว่าเดิม — ให้คนหนึ่ง
 * ออกเอกสารได้ทุกบริษัทโดยไม่ต้องยกเป็นผู้บริหาร (ซึ่งจะพ่วงเงินเดือนของทุกคนไปด้วย)
 */
export function crossCompany(session, permission) {
  return scopeOf(session, permission) === 'all';
}

/**
 * ผู้ใช้คนนี้ทำงานกับรายการของบริษัท `companyId` ได้ไหม
 *
 * ส่ง `permission` มาด้วยเมื่อรู้ว่ากำลังทำอะไรอยู่ — จะตัดสินจากขอบเขตของสิทธิ์นั้น
 * ทำให้การตั้งสิทธิ์รายบุคคลเป็น "ทุกบริษัท" มีผลจริง
 *
 * ไม่ส่งมาก็ยังใช้กติกาเดิม (ผู้บริหารข้ามบริษัทได้) แต่เพิ่มเจ้าของระบบเข้าไปด้วย
 * — เดิมตกหล่นไป ทำให้เจ้าของระบบซึ่งมีสิทธิ์สูงสุดกลับแตะรายการของบริษัทอื่นไม่ได้
 * ในบางปลายทาง ทั้งที่หน้าจอแสดงปุ่มให้กด
 */
export function ownsCompany(session, companyId, permission) {
  if (!session) return false;
  if (permission) return crossCompany(session, permission) || session.companyId === companyId;
  if (session.role === 'owner' || session.role === 'management') return true;
  return session.companyId === companyId;
}

/**
 * จัดการข้อมูลพนักงานคนนี้ได้ไหม (หน้าโปรไฟล์ เอกสาร บัญชีเข้าระบบ)
 *
 * ข้ามบริษัทได้ตาม **ขอบเขตของสิทธิ์** employee.manage ไม่ใช่ตำแหน่ง — เดิมเช็ค
 * role owner/management ทำให้พนักงานที่ได้สิทธิ์จัดการพนักงาน "ทุกบริษัท" เปิด
 * พนักงานของบริษัทอื่นในเครือแล้วเจอ 404 ทั้งที่รายชื่อแสดงให้กดได้
 * ตัวเองเปิดข้อมูลของตัวเองได้เสมอ
 */
export function canReachEmployee(session, employee, permission = 'employee.manage') {
  if (!session || !employee) return false;
  if (session.employeeId && session.employeeId === employee.id) return true;
  if (!ownsCompany(session, employee.companyId, permission)) return false;
  return can(session, permission);
}

/** May this session read/write a record owned by `employeeId`? */
export function ownsEmployee(session, employeeId, permission) {
  const scope = scopeOf(session, permission);
  if (scope === 'all' || scope === 'own') return true;
  return session?.employeeId != null && session.employeeId === employeeId;
}

export { can, scopeOf, canUploadVideo };
