/**
 * ตรวจและแปลงข้อมูลคู่ค้าจากฟอร์ม — ใช้ร่วมกันระหว่างสร้างใหม่ (POST) กับแก้ไข (PATCH)
 * รับเฉพาะช่องที่ส่งมา ช่องที่ไม่ส่งมาจะไม่อยู่ใน data (PATCH จึงไม่ล้างค่าเดิม)
 */

const text = (v, n) => {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, n) : null;
};

export function partnerInput(body, { requireName = false } = {}) {
  if (!body) return { error: 'ไม่มีข้อมูลที่จะบันทึก' };
  const data = {};

  if ('name' in body || requireName) {
    const name = text(body.name, 255);
    if (!name) return { error: 'กรุณากรอกชื่อลูกค้า/ผู้จำหน่าย' };
    data.name = name;
  }
  if ('taxId' in body) {
    const digits = String(body.taxId ?? '').replace(/\D/g, '');
    if (digits && digits.length !== 13) return { error: 'เลขประจำตัวผู้เสียภาษีต้องมี 13 หลัก' };
    data.taxId = digits || null;
  }
  if ('taxBranch' in body) {
    const b = String(body.taxBranch ?? '').replace(/\D/g, '');
    if (b && b.length !== 5) return { error: 'รหัสสาขาต้องมี 5 หลัก (สำนักงานใหญ่ = 00000)' };
    data.taxBranch = b || null;
  }
  if ('phone' in body) data.phone = text(body.phone, 100);
  if ('mobile' in body) data.mobile = text(body.mobile, 100);
  if ('email' in body) data.email = text(body.email, 255);
  if ('note' in body) data.note = text(body.note, 2000);
  if ('creditDays' in body) {
    if (body.creditDays === '' || body.creditDays == null) data.creditDays = null;
    else {
      const n = Number(body.creditDays);
      if (!Number.isInteger(n) || n < 0 || n > 365) return { error: 'เครดิตต้องเป็นจำนวนวัน 0–365' };
      data.creditDays = n;
    }
  }
  if ('isActive' in body) data.isActive = Boolean(body.isActive);
  return { data };
}
