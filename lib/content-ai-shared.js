/**
 * AI คอนเทนต์ TikTok — ค่าคงที่ที่ใช้ทั้งเบราว์เซอร์และเซิร์ฟเวอร์ (ห้าม import prisma)
 */

export const CONTENT_TYPES = {
  direct_sale: { label: 'ขายตรง', short: '🛒 ขายตรง', hint: 'โชว์สินค้า โปรโมชัน ปิดการขาย' },
  indirect_sale: { label: 'ขายทางอ้อม', short: '💬 ขายทางอ้อม', hint: 'เล่าเรื่อง ไลฟ์สไตล์ สอดแทรกสินค้าแบบเนียน ๆ' },
  trend_meme: { label: 'เทรนด์/มีม', short: '🔥 เทรนด์/มีม', hint: 'ดัดแปลงเทรนด์หรือมีมที่กำลังฮิตให้เข้ากับแบรนด์' },
  review: { label: 'รีวิว', short: '⭐ รีวิว', hint: 'รีวิวจริง ลูกค้าเล่า ก่อน-หลัง เปรียบเทียบ' },
  education: { label: 'ให้ความรู้', short: '📚 ให้ความรู้', hint: 'ทิปส์ ฮาวทู ความเชื่อผิด ๆ สาระที่เกี่ยวกับธุรกิจ' },
  behind_scenes: { label: 'เบื้องหลัง', short: '🎥 เบื้องหลัง', hint: 'เบื้องหลังการทำงาน ทีมงาน ขั้นตอนจริง สร้างความเชื่อใจ' },
  before_after: { label: 'ก่อน-หลัง', short: '🔁 ก่อน-หลัง', hint: 'เทียบผลลัพธ์ก่อนและหลังใช้สินค้า/บริการ' },
  promotion: { label: 'โปรโมชัน', short: '🏷️ โปรโมชัน', hint: 'แจ้งโปร ส่วนลด แคมเปญจำกัดเวลา' },
  qa: { label: 'ตอบคำถาม', short: '❓ ตอบคำถาม', hint: 'ตอบคอมเมนต์/คำถามที่ลูกค้าถามบ่อย' },
};

/** ประเภทตั้งต้นที่เลือกไว้ให้เมื่อสร้างหัวข้อใหม่ */
export const DEFAULT_CONTENT_TYPES = ['direct_sale', 'indirect_sale', 'trend_meme', 'review', 'education'];

/** คีย์ของประเภทที่เพิ่มเอง — ขึ้นต้น c_ ไม่ชนกับประเภทตั้งต้น */
export const isCustomTypeKey = (k) => /^c_[a-z0-9]{4,16}$/.test(String(k ?? ''));

/** ประเภททั้งหมดที่หัวข้อนี้เลือกได้: ตั้งต้น + ที่เพิ่มเอง → { key: { label, short, hint } } */
export function allContentTypes(custom) {
  const extra = Object.fromEntries(
    (Array.isArray(custom) ? custom : []).filter((c) => isCustomTypeKey(c?.key) && c.label).map((c) => [c.key, { label: c.label, short: `✨ ${c.label}`, hint: c.hint || '', custom: true }])
  );
  return { ...CONTENT_TYPES, ...extra };
}

/** ป้ายประเภทคอนเทนต์ — custom = customContentTypes ของหัวข้อ (หรือ snapshot ตอนสร้างรายงาน) */
export const typeLabel = (k, custom) => allContentTypes(custom)[k]?.short ?? k;

export const URGENCY = ['ทำวันนี้', 'ภายใน 3 วัน', 'ภายในสัปดาห์'];

export const GENDERS = ['ทุกเพศ', 'ผู้หญิงเป็นหลัก', 'ผู้ชายเป็นหลัก', 'LGBTQ+'];

export const DEFAULT_AUDIENCE = { ageRange: '', gender: 'ทุกเพศ', location: 'ทั่วประเทศไทย', interests: '', painPoints: '' };

/** รอบอัตโนมัติ — ตั้ง cron ของเซิร์ฟเวอร์ให้ยิง /api/cron/tiktok-content เวลานี้ (เวลาไทย) */
export const DAILY_TIME_LABEL = 'ทุกวัน 10:00 น.';
