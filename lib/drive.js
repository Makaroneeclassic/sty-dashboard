/**
 * ไดรฟ์เอกสาร — กติกาการมองเห็นและการแชร์
 *
 * หลักที่ยึดทั้งโมดูล: **ไฟล์เป็นส่วนตัวจนกว่าจะมีคนสั่งให้ไม่เป็น**
 * ไม่มีทางที่ไฟล์จะโผล่ให้คนอื่นเห็นโดยไม่มีใครกดแชร์ ยกเว้นผู้ที่ถือสิทธิ์
 * document.manage ซึ่งเป็นสิทธิ์ระดับผู้ดูแลที่ตั้งใจให้เห็นไดรฟ์ทุกคน
 *
 * การเข้าถึงมีสี่ทางเท่านั้น เรียงตามลำดับที่ตรวจ:
 *   1. เป็นเจ้าของไฟล์/โฟลเดอร์นั้นเอง
 *   2. ถือสิทธิ์ document.manage และอยู่บริษัทเดียวกัน (ผู้ดูแล)
 *   3. มีแถวใน document_shares ที่ชี้มาที่ไฟล์นั้น **หรือโฟลเดอร์แม่ชั้นใดก็ได้**
 *   4. visibility = 'company' และอยู่บริษัทเดียวกัน
 *
 * ลิงก์สาธารณะเป็นทางที่ห้า แต่เดินคนละเส้นทาง (ไม่ต้องล็อกอิน) จึงตรวจแยกที่
 * resolveLink() ไม่ปนกับสี่ข้อข้างบน
 */

export const VISIBILITY = {
  private: { label: 'ส่วนตัว', hint: 'เห็นคนเดียว', icon: 'Lock', tone: 'badge-neutral' },
  shared: { label: 'แชร์เฉพาะคน', hint: 'เฉพาะคนที่ระบุชื่อไว้', icon: 'UserPlus', tone: 'badge-info' },
  company: { label: 'ทั้งบริษัท', hint: 'ทุกคนในบริษัทเปิดดูได้', icon: 'Building2', tone: 'badge-warn' },
};

export const SHARE_PERMISSION = {
  view: { label: 'เปิดดู / ดาวน์โหลด', hint: 'แก้ไขหรือลบไม่ได้' },
  edit: { label: 'แก้ไขได้', hint: 'เปลี่ยนชื่อ ย้าย ลบ และอัปโหลดทับได้' },
};

/** มุมมองในแถบด้านซ้าย — ชุดเดียวกับที่ API รับเป็นพารามิเตอร์ view */
export const DRIVE_VIEWS = [
  { key: 'all', label: 'ไฟล์ทั้งหมด', icon: 'Folder', hint: 'ทุกอย่างที่คุณเข้าถึงได้' },
  { key: 'personal', label: 'ไฟล์ส่วนตัว', icon: 'User', hint: 'ไฟล์ของคุณที่ยังไม่ได้แชร์' },
  { key: 'recent', label: 'ล่าสุด', icon: 'History', hint: 'เรียงตามเวลาที่เพิ่มล่าสุด' },
  { key: 'favourites', label: 'รายการโปรด', icon: 'Star', hint: 'ที่ปักดาวไว้' },
  { key: 'sharedWithMe', label: 'แชร์กับฉัน', icon: 'Users', hint: 'คนอื่นแชร์มาให้' },
  { key: 'sharedByMe', label: 'ฉันแชร์ออกไป', icon: 'Share2', hint: 'ไฟล์ที่คุณแชร์ให้คนอื่น' },
  { key: 'links', label: 'แชร์ด้วยลิงก์', icon: 'Link', hint: 'ลิงก์สาธารณะที่ยังใช้ได้' },
  { key: 'everyone', label: 'ไดรฟ์ทุกคน', icon: 'ShieldCheck', hint: 'ผู้ดูแลเท่านั้น', adminOnly: true },
];

/** นามสกุลไฟล์ -> ชนิดที่ใช้เลือกไอคอนและกรอง */
export function fileKind(mimeType, name = '') {
  const ext = String(name).split('.').pop()?.toLowerCase() ?? '';
  const mime = String(mimeType ?? '');

  if (mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'svg'].includes(ext)) {
    return 'image';
  }
  if (mime.startsWith('video/') || ['mp4', 'mov', 'avi', 'mkv', 'webm'].includes(ext)) return 'video';
  if (mime.startsWith('audio/') || ['mp3', 'wav', 'm4a', 'ogg'].includes(ext)) return 'audio';
  if (mime === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (['doc', 'docx', 'odt'].includes(ext)) return 'doc';
  if (['xls', 'xlsx', 'csv', 'ods'].includes(ext)) return 'sheet';
  if (['ppt', 'pptx', 'odp'].includes(ext)) return 'slide';
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return 'archive';
  return 'file';
}

export const KIND_META = {
  image: { icon: 'Image', label: 'รูปภาพ', tone: 'text-[var(--color-ok)]' },
  video: { icon: 'Clapperboard', label: 'วิดีโอ', tone: 'text-[var(--color-violet,#7C3AED)]' },
  audio: { icon: 'Music', label: 'เสียง', tone: 'text-[var(--color-info)]' },
  pdf: { icon: 'FileText', label: 'PDF', tone: 'text-[var(--color-danger)]' },
  doc: { icon: 'FileType', label: 'เอกสาร', tone: 'text-[var(--color-brand)]' },
  sheet: { icon: 'Sheet', label: 'ตาราง', tone: 'text-[var(--color-ok)]' },
  slide: { icon: 'Presentation', label: 'สไลด์', tone: 'text-[var(--color-warn)]' },
  archive: { icon: 'FileArchive', label: 'ไฟล์บีบอัด', tone: 'text-[var(--color-ink-muted)]' },
  file: { icon: 'File', label: 'ไฟล์', tone: 'text-[var(--color-ink-muted)]' },
};

/**
 * สิทธิ์ที่ผู้ใช้คนนี้มีต่อไฟล์/โฟลเดอร์หนึ่งชิ้น
 *
 * @param {object} node       document หรือ folder (ต้องมี ownerUserId, companyId, visibility)
 * @param {object} session
 * @param {object} ctx
 * @param {boolean} ctx.isAdmin        ถือสิทธิ์ document.manage หรือไม่
 * @param {Set<string>} ctx.sharedView  id ที่ถูกแชร์มาแบบ view (รวมที่สืบทอดจากโฟลเดอร์แม่)
 * @param {Set<string>} ctx.sharedEdit  id ที่ถูกแชร์มาแบบ edit
 * @returns {{read:boolean, write:boolean, share:boolean, reason:string}}
 */
export function accessOf(
  node,
  session,
  { isAdmin = false, adminAllCompanies = false, sharedView, sharedEdit } = {}
) {
  if (!node) return deny();

  if (node.ownerUserId === session.sub) {
    return { read: true, write: true, share: true, reason: 'owner' };
  }

  /**
   * ผู้ดูแล — เห็นและจัดการไฟล์ของคนอื่นได้
   *
   * `adminAllCompanies` = สิทธิ์ document.manage เป็นระดับ "ทุกบริษัท" ซึ่งเป็น
   * สิทธิ์ของคนที่ดูแลทั้งเครือ — เดิมถูกล็อกไว้ที่บริษัทของตัวเองด้วย sameCompany()
   * ทำให้ไฟล์ของอีกบริษัทในเครือเปิดไม่ได้เลยทั้งที่สิทธิ์บอกว่าดูได้ทุกบริษัท
   *
   * เรื่องการ "แชร์ต่อ": เดิมห้ามผู้ดูแลทุกระดับ ด้วยเหตุผลว่าการแจกไฟล์ของคนอื่น
   * ควรเป็นการตัดสินใจของเจ้าของ — ซึ่งยังใช้กับผู้ดูแลระดับบริษัทเดียวอยู่
   * แต่คนที่ดูแลทั้งเครือคือคนที่รับผิดชอบไฟล์ทั้งระบบอยู่แล้ว (ลบได้ ย้ายได้
   * เปลี่ยนชื่อได้) การห้ามเฉพาะ "แชร์" จึงไม่ได้กันอะไรจริง นอกจากผลักให้ไป
   * ดาวน์โหลดแล้วส่งต่อเองนอกระบบ ซึ่งไม่เหลือร่องรอยเลย
   *
   * การแชร์ผ่านระบบมีชื่อผู้แชร์กำกับและถูกบันทึกใน Audit Log ทุกครั้ง
   */
  if (isAdmin && adminAllCompanies) {
    return { read: true, write: true, share: true, reason: 'admin-all' };
  }
  if (isAdmin && sameCompany(node, session)) {
    return { read: true, write: true, share: false, reason: 'admin' };
  }

  if (sharedEdit?.has(node.id)) {
    return { read: true, write: true, share: false, reason: 'shared-edit' };
  }
  if (sharedView?.has(node.id)) {
    return { read: true, write: false, share: false, reason: 'shared-view' };
  }

  if (node.visibility === 'company' && (adminAllCompanies || sameCompany(node, session))) {
    return { read: true, write: false, share: false, reason: 'company' };
  }

  return deny();
}

function deny() {
  return { read: false, write: false, share: false, reason: 'denied' };
}

function sameCompany(node, session) {
  return node.companyId === session.companyId;
}

/**
 * แผ่การแชร์โฟลเดอร์ลงไปยังลูกหลานทั้งหมด
 *
 * แชร์โฟลเดอร์หนึ่งครั้งต้องหมายถึงทุกอย่างข้างใน ไม่งั้นผู้ใช้ต้องกดแชร์ไฟล์ทีละใบ
 * ซึ่งไม่มีใครทำ แล้วจบด้วยการตั้ง visibility เป็น company ทั้งดุ้นแทน
 *
 * @param {Array} folders   โฟลเดอร์ทั้งหมดที่เกี่ยวข้อง (ต้องมี id, parentId)
 * @param {Set<string>} rootIds  id โฟลเดอร์ที่ถูกแชร์มาโดยตรง
 * @returns {Set<string>} id โฟลเดอร์ทั้งหมดที่เข้าถึงได้ รวมต้นทางด้วย
 */
export function expandFolderShares(folders, rootIds) {
  const childrenOf = new Map();
  for (const f of folders) {
    if (!childrenOf.has(f.parentId)) childrenOf.set(f.parentId, []);
    childrenOf.get(f.parentId).push(f.id);
  }

  const out = new Set();
  const queue = [...rootIds];
  while (queue.length > 0) {
    const id = queue.pop();
    if (out.has(id)) continue; // กันวนไม่รู้จบถ้าข้อมูลเสียจนเกิดวงกลม
    out.add(id);
    for (const child of childrenOf.get(id) ?? []) queue.push(child);
  }
  return out;
}

/** เส้นทางจากรากถึงโฟลเดอร์นี้ สำหรับ breadcrumb */
export function breadcrumbOf(folderId, folders) {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const path = [];
  let cursor = folderId;
  // จำกัดความลึกไว้กันข้อมูลที่ชี้วนกันเอง
  for (let depth = 0; cursor && depth < 32; depth += 1) {
    const node = byId.get(cursor);
    if (!node) break;
    path.unshift({ id: node.id, name: node.name });
    cursor = node.parentId;
  }
  return path;
}

/** ตรวจชื่อโฟลเดอร์/ไฟล์ก่อนบันทึก */
export function validateName(name) {
  const trimmed = String(name ?? '').trim();
  if (!trimmed) return 'กรุณากรอกชื่อ';
  if (trimmed.length > 255) return 'ชื่อยาวเกิน 255 ตัวอักษร';
  // อักขระที่ทำให้ชื่อไฟล์ใช้ไม่ได้เมื่อดาวน์โหลดลงเครื่อง Windows
  if (/[\\/:*?"<>|]/.test(trimmed)) return 'ชื่อห้ามมีอักขระ \\ / : * ? " < > |';
  return null;
}

/** ตรวจการตั้งค่าลิงก์สาธารณะ */
export function validateLink({ expiresAt, maxDownloads, password }) {
  if (expiresAt) {
    const d = new Date(expiresAt);
    if (Number.isNaN(d.getTime())) return 'วันหมดอายุไม่ถูกต้อง';
    if (d <= new Date()) return 'วันหมดอายุต้องเป็นเวลาในอนาคต';
  }
  if (maxDownloads != null && maxDownloads !== '') {
    const n = Number(maxDownloads);
    if (!Number.isInteger(n) || n < 1) return 'จำนวนครั้งที่เปิดได้ต้องเป็นจำนวนเต็มตั้งแต่ 1 ขึ้นไป';
  }
  if (password && String(password).length < 4) return 'รหัสผ่านลิงก์ต้องยาวอย่างน้อย 4 ตัวอักษร';
  return null;
}

/**
 * ลิงก์นี้ยังใช้ได้อยู่ไหม และถ้าไม่ได้เพราะอะไร
 * แยกเหตุผลออกจากกันเพื่อให้หน้าจอบอกผู้รับได้ตรงจุด — "ลิงก์หมดอายุ" กับ
 * "เปิดครบจำนวนแล้ว" คนละเรื่องกัน และวิธีแก้ต่างกัน
 */
export function linkStatus(link, now = new Date()) {
  if (!link) return { ok: false, reason: 'notFound', message: 'ไม่พบลิงก์นี้' };
  if (link.revokedAt) return { ok: false, reason: 'revoked', message: 'ลิงก์นี้ถูกยกเลิกแล้ว' };
  if (link.expiresAt && new Date(link.expiresAt) < now) {
    return { ok: false, reason: 'expired', message: 'ลิงก์นี้หมดอายุแล้ว' };
  }
  if (link.maxDownloads != null && link.downloadCount >= link.maxDownloads) {
    return { ok: false, reason: 'exhausted', message: 'ลิงก์นี้ถูกเปิดครบจำนวนที่กำหนดแล้ว' };
  }
  return { ok: true, needsPassword: Boolean(link.passwordHash) };
}

/** ขนาดรวมที่ผู้ใช้คนหนึ่งใช้ไป */
export function usageOf(documents) {
  return documents.reduce((sum, d) => sum + Number(d.fileSize ?? 0), 0);
}
