/**
 * รูปภาพประกอบของข้อมูลหลัก — รูปพนักงาน และรูปสินค้าในคลัง
 *
 * แยกจาก lib/storage.js เพราะที่นั่นดูแล "ไฟล์" ทั่วไป (เอกสาร วิดีโอ) ส่วนที่นี่คือ
 * กติกาเฉพาะของรูปที่ผูกกับแถวหนึ่งแถว: ใครอัปโหลดได้ เก็บไว้ที่ไหน ใหญ่ได้แค่ไหน
 * และแทนที่รูปเดิมเมื่ออัปโหลดรูปใหม่
 *
 * รูปเก่าถูกลบทันทีที่มีรูปใหม่มาแทน — ต่างจากไฟล์เอกสารที่เก็บทุกเวอร์ชันไว้
 * เพราะรูปพนักงานเวอร์ชันก่อนหน้าไม่มีคุณค่าทางการตรวจสอบ มีแต่จะเปลืองที่
 */

// ใช้ crypto ของ global ไม่ใช่ import จาก 'node:crypto' — โมดูลนี้ถูก import ทั้งฝั่ง
// เซิร์ฟเวอร์ (สร้าง key ตอนอัปโหลด) และฝั่งเบราว์เซอร์ (photoUrl ในฟอร์ม)
// Node 19+ กับเบราว์เซอร์ทุกตัวมี crypto.randomUUID() ให้อยู่แล้ว
const randomUUID = () => globalThis.crypto.randomUUID();

/** ชนิดรูปที่รับ — ตรงกับที่เบราว์เซอร์ทุกตัวแสดงได้โดยไม่ต้องแปลง */
export const PHOTO_MIMES = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];
export const PHOTO_ACCEPT = 'image/png,image/jpeg,image/webp';
export const MAX_PHOTO_MB = 8;

/**
 * ขนาดลายเซ็นที่แนะนำ — 320×320 px (จัตุรัส)
 *
 * ไม่ได้บังคับให้เป๊ะพิกเซล เพราะไฟล์ที่ส่งออกจากแอปเซ็นชื่อหรือสแกนเนอร์แทบไม่เคย
 * ได้ขนาดตรงเป๊ะ และการบังคับจะทำให้ต้องไปเปิดโปรแกรมแต่งรูปก่อนทุกครั้ง
 * — สิ่งที่มีผลกับหน้าตาเอกสารจริง ๆ คือ "อัตราส่วน" ไม่ใช่จำนวนพิกเซล
 * ไฟล์ที่ใหญ่กว่านี้ตามสัดส่วนเดิม (640×640) ยิ่งดีเพราะพิมพ์ออกมาคมกว่า
 *
 * ช่วงอัตราส่วนที่รับกว้างตั้งแต่จัตุรัสไปจนถึงแนวนอนยาว เพราะทั้งสองแบบใช้ได้จริง:
 * ลายเซ็นที่สแกนมาจากกระดาษมักเป็นแนวนอน ส่วนที่เซ็นในแอปมักได้กรอบจัตุรัส
 * ทุกแบบถูกย่อให้พอดีกรอบบนเอกสารโดยไม่บิดสัดส่วนอยู่แล้ว
 */
export const SIGNATURE_SIZE = { width: 320, height: 320 };
export const SIGNATURE_RATIO = { min: 0.5, max: 6, minWidth: 160 };

/**
 * งานที่รูปนี้ใช้ทำอะไร → เก็บไว้ที่ไหน และต้องมีสิทธิ์อะไร
 *
 * ตารางนี้เป็นตัวกันไม่ให้ผู้เรียกกำหนด path เองได้ — ค่าที่ส่งมาจากหน้าเว็บเป็นแค่
 * คีย์ของตาราง ส่วน prefix จริงถูกเขียนตายไว้ที่นี่
 */
/**
 * ถือสิทธิ์พอที่จะอัปรูปงานนี้ไหม
 *
 * `permission` ในตารางเป็นสตริงเดียวหรือหลายตัวก็ได้ — หลายตัวหมายถึง "อย่างใด
 * อย่างหนึ่งก็พอ" ไม่ใช่ต้องมีครบ เพราะเป็นคนละบทบาทที่ทำงานเดียวกันคนละมุม
 */
export function canUploadPhoto(can, session, spec) {
  const needed = Array.isArray(spec.permission) ? spec.permission : [spec.permission];
  return needed.some((p) => can(session, p));
}

export const PHOTO_PURPOSES = {
  employee: { category: 'photos/employee', permission: 'employee.manage', label: 'รูปพนักงาน' },
  inventory: { category: 'photos/inventory', permission: 'inventory.manage', label: 'รูปสินค้า' },
  /**
   * รูปสภาพรถและหน้าปัดไมล์ตอนรับ–ส่งงานรถตู้ — เก็บเป็นหลักฐานของงานนั้น
   *
   * คนที่ถ่ายรูปพวกนี้คือ **คนขับ** ซึ่งถือสิทธิ์ van.jobs ไม่ใช่ van.manage
   * (van.manage เป็นสิทธิ์ผู้ดูแล: จัดการรถ คนขับ และตัวเลขต้นทุน–กำไร)
   * ถ้าเช็คแค่ van.manage คนขับจะอัปรูปตอนเริ่มงาน–จบงานไม่ได้เลย ทั้งที่เป็น
   * ขั้นตอนบังคับของงานตัวเอง — รับได้ทั้งสองสิทธิ์
   */
  van: { category: 'photos/van', permission: ['van.jobs', 'van.manage'], label: 'รูปงานรถตู้' },
  /// โลโก้บริษัท — ขึ้นมุมซ้ายบนของระบบและบนหัวเอกสาร ใครแก้โปรไฟล์บริษัทได้ก็เปลี่ยนได้
  company: { category: 'photos/company', permission: 'company.profile.edit', label: 'โลโก้บริษัท' },
  /**
   * ลายเซ็นดิจิทัลของผู้มีอำนาจลงนาม
   *
   * บังคับ PNG อย่างเดียวเพราะต้องมีพื้นหลังโปร่งใส — JPEG จะได้กรอบขาวทับเส้นบรรทัด
   * เซ็นชื่อบนเอกสาร ซึ่งเห็นชัดมากเวลาพิมพ์ออกมา
   */
  /**
   * ไอคอนบนแท็บเบราว์เซอร์ (favicon) — ของระบบทั้งระบบ ไม่ใช่ของบริษัทใดบริษัทหนึ่ง
   *
   * ใช้สิทธิ์ settings.manage เพราะเป็นการตั้งค่าระดับระบบ ไม่ใช่โปรไฟล์บริษัท —
   * คนที่แก้ข้อมูลบริษัทได้ไม่ควรเปลี่ยนไอคอนที่ทุกบริษัทเห็นร่วมกัน
   *
   * รับ PNG · ICO · SVG: PNG เป็นแบบที่คนมีติดเครื่องมากที่สุด ส่วน ICO ยังมีคน
   * ทำมาจากเครื่องมือเดิม และ SVG คมทุกความละเอียดโดยไม่ต้องอัปหลายขนาด
   */
  favicon: {
    category: 'photos/favicon',
    permission: 'settings.manage',
    label: 'ไอคอนแท็บเบราว์เซอร์',
    mimes: ['image/png', 'image/x-icon', 'image/vnd.microsoft.icon', 'image/svg+xml'],
    maxBytes: 512 * 1024,
  },
  signature: {
    category: 'photos/signature',
    permission: 'company.profile.edit',
    label: 'ลายเซ็นผู้มีอำนาจลงนาม',
    mimes: ['image/png'],
    ratio: SIGNATURE_RATIO,
  },
};

/**
 * อ่านความกว้าง–สูงจากส่วนหัวของไฟล์ PNG
 *
 * ก้อน IHDR อยู่ต้นไฟล์เสมอตามสเปก: 8 ไบต์แรกเป็นลายเซ็นไฟล์ ตามด้วยความยาวก้อน
 * 4 ไบต์ ชื่อก้อน 4 ไบต์ แล้วจึงเป็นความกว้างและความสูงอย่างละ 4 ไบต์แบบ big-endian
 * — อ่านเองสั้นกว่าการลากไลบรารีประมวลผลรูปทั้งตัวมาไว้บนเซิร์ฟเวอร์เพื่อสองตัวเลขนี้
 *
 * @returns {{width:number,height:number}|null} null เมื่อไม่ใช่ PNG ที่อ่านได้
 */
export function pngSize(buffer) {
  if (!buffer || buffer.length < 24) return null;
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < signature.length; i += 1) {
    if (buffer[i] !== signature[i]) return null;
  }
  if (buffer.toString('ascii', 12, 16) !== 'IHDR') return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

/**
 * ตรวจไฟล์ตามข้อกำหนดของ purpose นั้น ๆ — คืนข้อความผิดพลาด หรือ null ถ้าผ่าน
 *
 * `buffer` ใส่มาเมื่ออยากให้ตรวจขนาดภาพด้วย (ต้องอ่านไฟล์ก่อนถึงจะรู้)
 */
export function validatePhotoFor(purpose, { mimeType, size, buffer } = {}) {
  const spec = PHOTO_PURPOSES[purpose];
  if (!spec) return 'ไม่รู้จักประเภทของรูปที่อัปโหลด';

  const mimes = spec.mimes ?? PHOTO_MIMES;
  if (!mimes.includes(mimeType)) {
    if (mimes.length === 1 && mimes[0] === 'image/png') {
      return 'ลายเซ็นต้องเป็นไฟล์ PNG พื้นหลังโปร่งใสเท่านั้น';
    }
    // ชนิดที่รับได้ต่างกันไปตามงาน — บอกตามที่งานนั้นรับจริง ไม่ใช่รายการตายตัว
    return spec.mimes
      ? `${spec.label}รองรับเฉพาะไฟล์ ${spec.mimes.map(extLabel).join(' · ')}`
      : 'รองรับเฉพาะไฟล์ PNG, JPEG และ WebP';
  }
  if (!size) return 'ไฟล์ว่าง';

  // บางงานต้องการไฟล์เล็กกว่าเพดานรวม เช่น favicon ที่เบราว์เซอร์โหลดทุกหน้า
  const cap = spec.maxBytes ?? MAX_PHOTO_MB * 1024 * 1024;
  if (size > cap) {
    return cap < 1024 * 1024
      ? `${spec.label}ต้องไม่เกิน ${Math.round(cap / 1024)} KB`
      : `รูปต้องไม่เกิน ${Math.round(cap / 1024 / 1024)} MB`;
  }

  if (spec.ratio && buffer) {
    const dim = pngSize(buffer);
    if (!dim) return 'อ่านไฟล์ PNG นี้ไม่ได้ — ลองบันทึกเป็น PNG ใหม่อีกครั้ง';
    if (dim.width < spec.ratio.minWidth) {
      return `รูปเล็กเกินไป (${dim.width}×${dim.height} px) — ควรกว้างอย่างน้อย ${spec.ratio.minWidth} px แนะนำ ${SIGNATURE_SIZE.width}×${SIGNATURE_SIZE.height} px`;
    }
    const ratio = dim.width / dim.height;
    if (ratio < spec.ratio.min || ratio > spec.ratio.max) {
      return `สัดส่วนรูปไม่เหมาะกับช่องลายเซ็น (ได้ ${dim.width}×${dim.height} px) — ควรเป็นแนวนอนราว ${SIGNATURE_SIZE.width}×${SIGNATURE_SIZE.height} px แล้วครอบพื้นที่ว่างรอบลายเซ็นออก`;
    }
  }

  return null;
}

/** ชื่อชนิดไฟล์แบบที่คนอ่านเข้าใจ — ใช้ในข้อความบอกว่ารับอะไรได้บ้าง */
function extLabel(mime) {
  const map = {
    'image/png': 'PNG',
    'image/jpeg': 'JPEG',
    'image/webp': 'WebP',
    'image/svg+xml': 'SVG',
    'image/x-icon': 'ICO',
    'image/vnd.microsoft.icon': 'ICO',
  };
  return map[mime] ?? mime;
}

/** `company/<id>/photos/employee/<uuid>.jpg` */
export function photoKey({ companyId, purpose, filename }) {
  const spec = PHOTO_PURPOSES[purpose];
  if (!spec) throw new Error('purpose ไม่ถูกต้อง');

  const ext = String(filename ?? '')
    .split('.')
    .pop()
    ?.toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 8);
  return `company/${companyId}/${spec.category}/${randomUUID()}${ext ? `.${ext}` : ''}`;
}

/** ตรวจรูปก่อนรับ — คืนข้อความผิดพลาด หรือ null ถ้าผ่าน */
export function validatePhoto({ mimeType, size }) {
  if (!PHOTO_MIMES.includes(mimeType)) return 'รองรับเฉพาะไฟล์ PNG, JPEG และ WebP';
  if (!size) return 'ไฟล์ว่าง';
  if (size > MAX_PHOTO_MB * 1024 * 1024) return `รูปต้องไม่เกิน ${MAX_PHOTO_MB} MB`;
  return null;
}

/**
 * ที่อยู่สำหรับแสดงรูป
 *
 * ชี้ผ่าน route ของเราเองเสมอ ไม่ใช่ URL ที่เซ็นแล้วของ R2 — URL ที่เซ็นหมดอายุใน
 * 15 นาที ส่วนรูปพนักงานอยู่ในหน้าที่เปิดค้างไว้ทั้งวัน
 */
export function photoUrl(key) {
  if (!key) return null;
  return `/api/files/${String(key).split('/').map(encodeURIComponent).join('/')}`;
}

/** key นี้เป็นรูปของบริษัทนี้จริงไหม */
export function isPhotoKey(key, companyId) {
  return typeof key === 'string' && key.startsWith(`company/${companyId}/photos/`);
}
