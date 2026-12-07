/** สถานะเรื่องเคลม — แยกไฟล์เพราะหน้าจอฝั่งเบราว์เซอร์ใช้ด้วย (lib/warranty.js ใช้ crypto ของ Node) */
export const CLAIM_STATUS = {
  new: { label: 'เคลมใหม่', tone: 'badge-danger' },
  in_progress: { label: 'กำลังดำเนินการ', tone: 'badge-warn' },
  done: { label: 'เสร็จแล้ว', tone: 'badge-ok' },
  rejected: { label: 'ไม่รับเคลม', tone: 'badge-neutral' },
};
