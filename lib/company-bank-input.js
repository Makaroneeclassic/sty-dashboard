/** ตรวจข้อมูลบัญชีธนาคารจากฟอร์มตั้งค่า — ใช้ร่วมกันระหว่างเพิ่มและแก้ */
const text = (v, n) => {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, n) : null;
};

export function bankAccountInput(body, { partial = false } = {}) {
  const data = {};
  for (const [key, max, label] of [
    ['bankName', 100, 'ธนาคาร'],
    ['accountName', 150, 'ชื่อบัญชี'],
    ['accountNo', 50, 'เลขที่บัญชี'],
  ]) {
    if (partial && !(key in (body ?? {}))) continue;
    const v = text(body?.[key], max);
    if (!v) return { error: `กรุณากรอก${label}` };
    data[key] = v;
  }
  if (!partial || 'branch' in (body ?? {})) data.branch = text(body?.branch, 100);
  if (!partial || 'label' in (body ?? {})) data.label = text(body?.label, 100);
  if (body && 'isActive' in body) data.isActive = Boolean(body.isActive);
  return { data };
}

/** ผู้ใช้คนนี้แก้ข้อมูลบริษัทนี้ได้ไหม — กติกาเดียวกับ PATCH /api/companies/:id */
export function canEditCompany(session, companyId) {
  const cross = session.role === 'owner' || session.role === 'management';
  return cross || companyId === session.companyId;
}
