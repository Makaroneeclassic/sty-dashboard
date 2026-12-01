/**
 * งานติดตั้งฟิล์ม — ค่าคงที่และตัวช่วยที่ใช้ได้ทั้งเบราว์เซอร์และเซิร์ฟเวอร์ (ห้าม import prisma)
 */

export const JOB_STATUS = {
  scheduled: { label: 'นัดติดตั้งแล้ว', tone: 'badge-info' },
  in_progress: { label: 'กำลังติดตั้ง', tone: 'badge-warn' },
  completed: { label: 'ติดตั้งเสร็จ', tone: 'badge-ok' },
  cancelled: { label: 'ยกเลิก', tone: 'badge-neutral' },
};

export const CLAIM_STATUS = {
  open: { label: 'รับเรื่อง', tone: 'badge-danger' },
  scheduled: { label: 'นัดเข้าแก้', tone: 'badge-warn' },
  resolved: { label: 'แก้เสร็จ', tone: 'badge-ok' },
  rejected: { label: 'ไม่อยู่ในเงื่อนไข', tone: 'badge-neutral' },
};

export const OPEN_CLAIM_STATUSES = ['open', 'scheduled'];

/** ประกันใกล้หมด = เหลือไม่เกินกี่วัน */
export const WARRANTY_EXPIRING_DAYS = 60;

const DAY = 86_400_000;

/** สถานะรับประกันของงานหนึ่ง ณ วันนี้ */
export function warrantyState(job, now = new Date()) {
  if (job.status !== 'completed' || !job.warrantyUntil) return { key: 'none', label: '—', tone: 'badge-neutral', daysLeft: null };
  const end = new Date(job.warrantyUntil).getTime() + DAY - 1;
  const daysLeft = Math.ceil((end - now.getTime()) / DAY);
  if (daysLeft < 0) return { key: 'expired', label: 'หมดประกัน', tone: 'badge-neutral', daysLeft };
  if (daysLeft <= WARRANTY_EXPIRING_DAYS) return { key: 'expiring', label: `เหลือ ${daysLeft} วัน`, tone: 'badge-warn', daysLeft };
  return { key: 'active', label: 'อยู่ในประกัน', tone: 'badge-ok', daysLeft };
}

/** วันหมดประกัน "YYYY-MM-DD" = วันติดตั้งเสร็จ (เวลาไทย) + ปี */
export function warrantyUntilOf(completedAt, years) {
  const th = new Date(new Date(completedAt).getTime() + 7 * 3600_000);
  const end = new Date(Date.UTC(th.getUTCFullYear() + Number(years || 0), th.getUTCMonth(), th.getUTCDate()));
  return end.toISOString().slice(0, 10);
}

/** กุญแจจับคู่ลูกค้าคนเดิม — เบอร์โทร (ตัวเลขล้วน) ไม่มีเบอร์ใช้ชื่อ */
export function customerKeyOf(job) {
  const phone = String(job.customerPhone ?? '').replace(/\D/g, '');
  if (phone.length >= 9) return `p:${phone}`;
  return `n:${String(job.customerName ?? '').trim().toLowerCase().replace(/\s+/g, ' ')}`;
}

/** วันที่ตามเวลาไทย "YYYY-MM-DD" */
export function thaiDayKey(value) {
  return new Date(new Date(value).getTime() + 7 * 3600_000).toISOString().slice(0, 10);
}

/** ค่าในช่อง <input type="datetime-local"> ตามเวลาไทย */
export function toThaiLocalInput(value) {
  if (!value) return '';
  return new Date(new Date(value).getTime() + 7 * 3600_000).toISOString().slice(0, 16);
}
