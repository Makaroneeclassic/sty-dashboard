/**
 * สายอนุมัติหลายขั้นตามวงเงิน
 *
 * ปัญหา: ระบบเดิมอนุมัติขั้นเดียว ใครมีสิทธิ์ก็กดจบ — พอองค์กรโตขึ้น ใบซื้อของ
 * หลักแสนกับหลักร้อยไม่ควรผ่านมือคนเท่ากัน
 *
 * ทางแก้ที่เลือก: **ไม่เพิ่มสถานะใหม่** ใบที่ยังผ่านไม่ครบทุกขั้นยังเป็น "รออนุมัติ"
 * เหมือนเดิม แล้วนับขั้นที่ผ่านแล้วจากตาราง approval_steps — หน้าอื่น รายงาน และ
 * การแจ้งเตือนที่อ่านสถานะอยู่แล้วจึงไม่ต้องแก้อะไรเลย และบริษัทที่ไม่ได้ตั้งกติกา
 * ก็ทำงานเหมือนเดิมทุกอย่าง
 *
 * เก็บเป็น "บทบาท" ไม่ใช่รายชื่อคน — คนลาออกไม่ทำให้ใบค้างอยู่กลางสาย
 */

export const APPROVAL_MODULES = {
  purchase: { label: 'ใบขอซื้อ', amountField: 'totalAmount' },
  expense: { label: 'เบิกจ่าย', amountField: 'amount' },
  advance: { label: 'เงินทดรองจ่าย', amountField: 'requestedAmount' },
};

/** บทบาทที่ตั้งเป็นผู้อนุมัติได้ เรียงจากอำนาจน้อยไปมาก */
export const APPROVER_ROLES = [
  { key: 'admin', label: 'แอดมิน / หัวหน้าฝ่าย' },
  { key: 'management', label: 'ผู้บริหาร' },
  { key: 'owner', label: 'เจ้าของระบบ' },
];

const RANK = { employee: 1, admin: 2, management: 3, owner: 4 };

/**
 * กติกาที่ใช้กับยอดนี้ = กติกาที่ minAmount สูงที่สุดแต่ยังไม่เกินยอด
 *
 * @param {Array} policies กติกาของบริษัท (โมดูลเดียวกัน)
 * @param {number} amount
 * @returns {string[]} ลำดับบทบาทที่ต้องผ่าน — [] = ใช้การอนุมัติขั้นเดียวแบบเดิม
 */
export function rolesFor(policies = [], amount = 0) {
  const value = Number(amount) || 0;
  const match = policies
    .filter((p) => p.isActive !== false && Number(p.minAmount) <= value)
    .sort((a, b) => Number(b.minAmount) - Number(a.minAmount))[0];

  if (!match) return [];
  const roles = Array.isArray(match.roles) ? match.roles : [];
  return roles.filter((r) => RANK[r]);
}

/**
 * ขั้นถัดไปที่รออยู่ และผู้ใช้คนนี้กดได้ไหม
 *
 * ผู้มีอำนาจสูงกว่าอนุมัติแทนขั้นล่างได้ (ผู้บริหารกดขั้นของแอดมินได้) — สายอนุมัติ
 * มีไว้กันการอนุมัติเงินก้อนใหญ่คนเดียว ไม่ได้มีไว้บังคับให้ผู้บริหารรอหัวหน้า
 *
 * แต่ **คนเดียวกันกดสองขั้นไม่ได้** ซึ่งเป็นหัวใจของการมีหลายขั้น
 *
 * @param {{roles: string[], steps: Array, session: object}} input
 * @returns {{index: number, role: string|null, done: boolean, canApprove: boolean, reason: string|null}}
 */
export function nextStepFor({ roles = [], steps = [], session }) {
  if (roles.length === 0) {
    return { index: 0, role: null, done: false, canApprove: true, reason: null, total: 1, passed: 0 };
  }

  const passed = steps.length;
  if (passed >= roles.length) {
    return { index: passed, role: null, done: true, canApprove: false, reason: 'อนุมัติครบทุกขั้นแล้ว', total: roles.length, passed };
  }

  const role = roles[passed];
  const already = steps.some((s) => s.approvedById === session?.sub);
  const rankOk = (RANK[session?.role] ?? 0) >= (RANK[role] ?? 99);

  return {
    index: passed,
    role,
    done: false,
    total: roles.length,
    passed,
    canApprove: rankOk && !already,
    reason: already
      ? 'คุณอนุมัติใบนี้ไปแล้วหนึ่งขั้น — ขั้นที่เหลือต้องเป็นคนอื่น'
      : rankOk
        ? null
        : `ขั้นนี้ต้องให้${labelOfRole(role)}เป็นผู้อนุมัติ`,
  };
}

export function labelOfRole(role) {
  return APPROVER_ROLES.find((r) => r.key === role)?.label ?? role;
}

/** ข้อความบอกความคืบหน้า เช่น "อนุมัติแล้ว 1 จาก 2 ขั้น" */
export function progressText({ roles = [], steps = [] }) {
  if (roles.length === 0) return null;
  return `อนุมัติแล้ว ${Math.min(steps.length, roles.length)} จาก ${roles.length} ขั้น`;
}
