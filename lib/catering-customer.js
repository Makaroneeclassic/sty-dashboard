/**
 * ลูกค้าของหม้อโปรด — กติกาที่ใช้ร่วมกันระหว่าง API กับหน้าจอ
 *
 * ตาราง ctr_customers มาจากระบบเดิม จึงบังคับให้มี customerCode และ phone
 * ค่าทั้งสองอย่างนี้ระบบสร้างให้เองเมื่อผู้ใช้ไม่ได้กรอก — คนรับออเดอร์ทางโทรศัพท์
 * ไม่ควรต้องคิดรหัสลูกค้าเองก่อนบันทึกงาน
 */

/** ประเภทลูกค้าที่เลือกได้ */
export const CUSTOMER_TYPES = [
  { key: 'individual', label: 'บุคคลธรรมดา' },
  { key: 'organization', label: 'บริษัท / หน่วยงาน' },
];

/**
 * รหัสลูกค้าใหม่ — CT-<8 หลักท้ายของเวลา><ตัวสุ่ม>
 *
 * ไม่ใช้ตัวนับแบบเรียงเลข เพราะการอ่านเลขล่าสุดแล้ว +1 นอกทรานแซกชันชนกันได้
 * เมื่อมีคนกดพร้อมกัน และรหัสลูกค้าไม่ใช่เลขที่เอกสารที่ต้องเรียงต่อเนื่องตามกฎหมาย
 */
export function nextCustomerCode(now = Date.now()) {
  const stamp = String(now).slice(-8);
  const salt = Math.floor(Math.random() * 36 ** 2)
    .toString(36)
    .padStart(2, '0')
    .toUpperCase();
  return `CT-${stamp}${salt}`;
}

/** ช่องที่แก้ไขได้จากฟอร์ม — กัน mass assignment ที่จะเผลอให้เขียนทับยอดสะสม */
export function customerFieldsOf(body = {}) {
  const text = (v, max) => {
    const s = String(v ?? '').trim();
    return s ? s.slice(0, max) : null;
  };
  return {
    fullName: text(body.fullName, 128),
    displayName: text(body.displayName, 128),
    customerType: body.customerType === 'organization' ? 'organization' : 'individual',
    phone: text(body.phone, 32),
    phoneAlt: text(body.phoneAlt, 32),
    email: text(body.email, 190),
    lineId: text(body.lineId, 64),
    taxId: text(body.taxId, 20),
    isVatRegistered: Boolean(body.isVatRegistered),
    notes: text(body.notes, 2000),
  };
}

/**
 * ตรวจข้อมูลก่อนบันทึก — คืนข้อความผิดพลาด หรือ null ถ้าผ่าน
 *
 * บังคับแค่ชื่อ เพราะออเดอร์ที่รับทางไลน์บางทีมีแค่ชื่อร้านกับที่อยู่ ยังไม่มีเบอร์
 * เบอร์ที่ว่างไว้เก็บเป็นขีดกลาง เพื่อให้คอลัมน์ที่ระบบเดิมตั้งเป็น NOT NULL ยังใช้ได้
 */
export function validateCustomer(fields) {
  if (!fields.fullName) return 'กรุณากรอกชื่อลูกค้า';
  if (fields.taxId && !/^\d{13}$/.test(fields.taxId)) return 'เลขประจำตัวผู้เสียภาษีต้องเป็นตัวเลข 13 หลัก';
  if (fields.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(fields.email)) return 'อีเมลไม่ถูกต้อง';
  return null;
}

/** ชื่อที่ใช้แสดง — displayName ถ้ามี ไม่งั้นชื่อเต็ม */
export function customerLabel(customer) {
  return customer?.displayName || customer?.fullName || 'ไม่ระบุชื่อ';
}

/**
 * ลูกค้าคนเดียวกันหรือเปล่า — ใช้ตอนสร้างอัตโนมัติจากออเดอร์
 * เบอร์ตรงถือว่าคนเดียวกัน ไม่มีเบอร์ค่อยเทียบชื่อ
 */
export function matchCustomerWhere(companyId, { phone, fullName }) {
  const cleanPhone = String(phone ?? '').replace(/\D/g, '');
  const or = [];
  if (cleanPhone.length >= 9) or.push({ phone: { contains: cleanPhone.slice(-9) } });
  if (fullName) or.push({ fullName: { equals: fullName, mode: 'insensitive' } });
  if (or.length === 0) return null;
  return { companyId, deletedAt: null, OR: or };
}
