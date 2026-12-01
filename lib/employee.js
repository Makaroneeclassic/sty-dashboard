/**
 * ค่าคงที่ของโมดูลพนักงาน
 *
 * แยกออกจาก route handler เพราะไฟล์ route.js ของ Next.js อนุญาตให้ export
 * ได้เฉพาะชื่อที่กำหนด (GET/POST/…) การ export ค่าคงที่จากที่นั่นจะทำให้ build เตือน
 */

/** หมวดเอกสารส่วนตัวของพนักงาน — ไฟล์จริงเก็บบน Cloudflare R2 */
export const EMPLOYEE_DOC_CATEGORIES = [
  { key: 'id_card', label: 'สำเนาบัตรประชาชน' },
  { key: 'house_registration', label: 'สำเนาทะเบียนบ้าน' },
  { key: 'education', label: 'วุฒิการศึกษา' },
  { key: 'contract', label: 'สัญญาจ้าง' },
  { key: 'bank_book', label: 'สำเนาหน้าสมุดบัญชี' },
  { key: 'medical', label: 'ใบรับรองแพทย์' },
  { key: 'certificate', label: 'ใบรับรอง / ประกาศนียบัตร' },
  { key: 'other', label: 'เอกสารอื่นๆ' },
];

export const GENDER_OPTIONS = [
  { key: 'male', label: 'ชาย' },
  { key: 'female', label: 'หญิง' },
  { key: 'other', label: 'อื่นๆ' },
];

export const MARITAL_OPTIONS = [
  { key: 'single', label: 'โสด' },
  { key: 'married', label: 'สมรส' },
  { key: 'divorced', label: 'หย่า' },
  { key: 'widowed', label: 'หม้าย' },
];

export const EMPLOYMENT_TYPES = [
  { key: 'fulltime', label: 'พนักงานประจำ' },
  { key: 'probation', label: 'ทดลองงาน' },
  { key: 'parttime', label: 'พาร์ทไทม์' },
  { key: 'contract', label: 'สัญญาจ้าง' },
];

export const EDUCATION_LEVELS = [
  'ต่ำกว่า ม.6',
  'ม.6 / ปวช.',
  'ปวส. / อนุปริญญา',
  'ปริญญาตรี',
  'ปริญญาโท',
  'ปริญญาเอก',
];

export function docCategoryLabel(key) {
  return EMPLOYEE_DOC_CATEGORIES.find((c) => c.key === key)?.label ?? key;
}

/** ชื่อเต็มพร้อมคำนำหน้า */
export function fullNameOf(employee) {
  if (!employee) return '-';
  return [employee.titleTh, employee.firstName, employee.lastName].filter(Boolean).join(' ');
}
