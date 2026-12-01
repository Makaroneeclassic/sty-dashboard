/**
 * ลงเวลาเข้างาน
 *
 * กติกาที่ตั้งใจให้ต่างจากระบบลงเวลาทั่วไป:
 *
 *   1. **ต้องมีพิกัด** — กดเช็คอินโดยไม่ให้สิทธิ์ตำแหน่งที่ตั้งไม่ได้ ไม่ใช่แค่เตือน
 *      เพราะเวลาที่บันทึกโดยไม่รู้ว่าอยู่ที่ไหนไม่ต่างจากให้เพื่อนกดแทน
 *   2. **หนึ่งวันหนึ่งแถว** — กดซ้ำได้ไม่จำกัดแต่ไม่เปลี่ยนเวลาที่บันทึกไว้แล้ว
 *      เวลาเข้างานคือครั้งแรกของวันเสมอ
 *   3. **วันทำงานคิดที่เซิร์ฟเวอร์** — นาฬิกาเครื่องผู้ใช้ตั้งเองได้ ถ้าเชื่อวันที่
 *      จากเบราว์เซอร์ ก็ลงเวลาย้อนหลังได้ด้วยการเปลี่ยนวันที่ในเครื่อง
 *
 *   4. **ออกงานคิดชั่วโมงจริง** — เวลาที่ทำงานได้จริงคือ ออก − เข้า − พัก
 *      คิดที่เซิร์ฟเวอร์และเก็บผลไว้ในแถวนั้นเลย รอบเงินเดือนจึงอ่านได้ตรง ๆ
 *      โดยไม่ต้องคำนวณย้อนหลังจากเวลาดิบทุกครั้ง
 */

/** เปิดใช้การลงเวลาออกงานหรือยัง */
export const ATTENDANCE_CHECKOUT_ENABLED = true;

export const ATTENDANCE_STATUS = {
  present: { key: 'present', label: 'ตรงเวลา', tone: 'badge-ok' },
  late: { key: 'late', label: 'สาย', tone: 'badge-warn' },
};

/** ค่าเริ่มต้นเมื่อบริษัทยังไม่ได้ตั้งเวลาเข้างาน */
export const DEFAULT_WORK_START = '09:00';
export const DEFAULT_WORK_END = '18:00';
export const DEFAULT_GRACE_MINUTES = 15;
export const DEFAULT_BREAK_MINUTES = 60;

/** เขตเวลาไทย — ระบบนี้ใช้ที่เดียว ไม่ต้องเก็บ timezone ต่อบริษัท */
const TH_OFFSET_MINUTES = 7 * 60;

/**
 * วันทำงาน (YYYY-MM-DD) ตามเวลาไทย ของเวลาที่ให้มา
 *
 * เซิร์ฟเวอร์อาจรันในเขตเวลา UTC — ถ้าใช้ toISOString() ตรง ๆ คนที่กดเช็คอิน
 * ตอนตีหนึ่งของไทยจะถูกบันทึกเป็นของ "เมื่อวาน"
 */
export function workDateOf(at = new Date()) {
  const shifted = new Date(at.getTime() + TH_OFFSET_MINUTES * 60_000);
  return shifted.toISOString().slice(0, 10);
}

/**
 * กะที่ข้ามเที่ยงคืน — เข้างานแล้วยังไม่ได้ลงเวลาออก แต่วันที่ (ตามปฏิทิน) เปลี่ยนไปแล้ว
 *
 * วันทำงานคิดจากวันที่ตอนกด พอเลยเที่ยงคืนระบบจึงหาแถว "วันนี้" ไม่เจอ แล้วโชว์ปุ่ม
 * เช็คอินเข้างาน — คนที่ทำงานเลยเที่ยงคืนจะกดออกไม่ได้ และถ้ากดปุ่มที่ขึ้นมาก็กลายเป็น
 * เข้างานวันใหม่ (เจอจริง) จึงต้องถามว่า "ออกจากงานของเมื่อวาน หรือเข้างานวันใหม่"
 *
 * จำกัดที่ 18 ชั่วโมงนับจากเวลาเข้า — เลยกว่านั้นถือว่าลืมกดออก ให้ฝ่ายบุคคลแก้
 * ไม่งั้นคนที่ลืมกดออกเมื่อวานจะได้ชั่วโมงทำงานยี่สิบกว่าชั่วโมงจากการกดตอนเช้า
 */
export const OPEN_SHIFT_MAX_HOURS = 18;

/** วันทำงานก่อนหน้าของ workDate "YYYY-MM-DD" */
export function previousWorkDate(workDate) {
  const d = new Date(`${workDate}T00:00:00.000Z`);
  return new Date(d.getTime() - 86_400_000).toISOString().slice(0, 10);
}

/**
 * แถวลงเวลาของวันก่อนที่ยังเปิดอยู่และยังอยู่ในกรอบ 18 ชั่วโมง — null ถ้าไม่มี
 * @param db prisma (หรือ tx)
 */
export async function findOpenShift(db, employeeId, now = new Date()) {
  if (!employeeId) return null;
  const workDate = new Date(`${previousWorkDate(workDateOf(now))}T00:00:00.000Z`);
  const row = await db.attendance.findUnique({
    where: { employeeId_workDate: { employeeId, workDate } },
  });
  if (!row || row.checkOutAt || !row.checkInAt) return null;
  const hours = (now.getTime() - new Date(row.checkInAt).getTime()) / 3_600_000;
  return hours >= 0 && hours <= OPEN_SHIFT_MAX_HOURS ? row : null;
}

/** นาทีนับจากเที่ยงคืนตามเวลาไทย */
export function minutesOfDayTh(at = new Date()) {
  const shifted = new Date(at.getTime() + TH_OFFSET_MINUTES * 60_000);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
}

/** '09:00' → 540 ; คืน null เมื่อรูปแบบไม่ถูกต้อง */
export function parseTimeToMinutes(value) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? '').trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/**
 * สายหรือไม่ และสายกี่นาที
 *
 * เวลาผ่อนผันถูกนับรวมเป็น "ยังไม่สาย" — เข้างาน 09:15 พอดีเมื่อผ่อนผัน 15 นาที
 * ถือว่าตรงเวลา นาทีที่ 16 จึงเริ่มสาย และตัวเลขที่รายงานคือสายจากเวลาเข้างานจริง
 * (09:20 = สาย 20 นาที) ไม่ใช่สายจากเวลาผ่อนผัน — คนอ่านรายงานอยากรู้ว่าห่างจาก
 * เวลาเข้างานเท่าไร ไม่ใช่ห่างจากเส้นผ่อนผัน
 */
export function lateOf({ at = new Date(), workStartTime, graceMinutes, enabled = true } = {}) {
  // ปิดการนับสายไว้ = ทุกคนที่มาถือว่าตรงเวลา แต่เวลาเข้างานยังถูกบันทึกตามจริง
  if (!enabled) return { status: 'present', lateMinutes: 0 };

  const start = parseTimeToMinutes(workStartTime) ?? parseTimeToMinutes(DEFAULT_WORK_START);
  const grace = Number.isFinite(Number(graceMinutes)) ? Number(graceMinutes) : DEFAULT_GRACE_MINUTES;
  const now = minutesOfDayTh(at);

  const diff = now - start;
  if (diff <= grace) return { status: 'present', lateMinutes: 0 };
  return { status: 'late', lateMinutes: Math.max(0, diff) };
}

/**
 * กลับก่อนเวลาเลิกงานกี่นาที
 *
 * ใช้เกณฑ์เดียวกับการนับสาย: ปิดระบบตรวจสาย = ไม่ตัดสินเรื่องกลับก่อนด้วย
 * เพราะที่ทำงานยืดหยุ่นเวลาเข้า ก็ยืดหยุ่นเวลาออกเป็นธรรมดา
 */
export function earlyLeaveOf({ at = new Date(), workEndTime, enabled = true } = {}) {
  if (!enabled) return 0;
  const end = parseTimeToMinutes(workEndTime) ?? parseTimeToMinutes(DEFAULT_WORK_END);
  const now = minutesOfDayTh(at);
  // ออกหลังเที่ยงคืน (กะดึก) ถือว่าอยู่ครบ ไม่ใช่กลับก่อนเกือบทั้งวัน
  if (now < 4 * 60) return 0;
  return Math.max(0, end - now);
}

/**
 * นาทีที่ทำงานจริงของวัน = ออก − เข้า − เวลาพัก
 *
 * หักเวลาพักเฉพาะวันที่ทำงานเกินเวลาพักจริง ๆ — คนที่เข้ามาสองชั่วโมงแล้วกลับ
 * ไม่ควรโดนหักพักกลางวันหนึ่งชั่วโมงทั้งที่ไม่ได้อยู่ถึงเวลาพัก
 */
export function workedMinutesOf({ checkInAt, checkOutAt, breakMinutes = DEFAULT_BREAK_MINUTES } = {}) {
  if (!checkInAt || !checkOutAt) return null;
  const span = Math.round((new Date(checkOutAt) - new Date(checkInAt)) / 60_000);
  if (!Number.isFinite(span) || span <= 0) return 0;
  const brk = Math.max(0, Number(breakMinutes) || 0);
  // กันเคสกดออกทันทีหลังกดเข้า: ทำงาน 30 นาที ไม่ควรกลายเป็นติดลบ
  return span > brk ? span - brk : span;
}

/** '7:30' จาก 450 นาที — ใช้ทั้งบนหน้าจอและในรายงาน */
export function formatMinutes(total) {
  const n = Math.max(0, Math.round(Number(total) || 0));
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
}

/**
 * ระยะห่างระหว่างสองพิกัดเป็นเมตร (haversine)
 *
 * ไม่ใช้ไลบรารีเพราะต้องการแค่ระยะสั้น ๆ ระดับไม่กี่กิโลเมตร ซึ่งสูตรนี้แม่นพอ
 * และต้องเรียกได้ทั้งฝั่งเซิร์ฟเวอร์และในเบราว์เซอร์
 */
export function distanceMeters(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (Number(deg) * Math.PI) / 180;
  const R = 6_371_000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)));
}

/**
 * เทียบพิกัดที่กดกับที่ตั้งสำนักงาน
 *
 * บริษัทที่ยังไม่ได้ตั้งพิกัดหรือรัศมี = ไม่ตรวจ (คืน distance เป็น null) — ต้องเป็น
 * แบบนี้เพราะระบบนี้มีทั้งพนักงานออฟฟิศและคนขับรถที่ทำงานนอกสถานที่ทั้งวัน
 * บริษัทที่ตั้งค่าไว้แต่ไม่ได้บังคับ (strict = false) จะยังกดได้ แต่ติดธงไว้ให้ตรวจย้อนหลัง
 *
 * @returns {{distance: number|null, outside: boolean, blocked: boolean, error: string|null}}
 */
export function checkGeofence({ lat, lng, company } = {}) {
  const radius = Number(company?.geofenceRadiusM);
  const officeLat = company?.officeLat == null ? null : Number(company.officeLat);
  const officeLng = company?.officeLng == null ? null : Number(company.officeLng);

  if (!Number.isFinite(radius) || radius <= 0 || officeLat == null || officeLng == null) {
    return { distance: null, outside: false, blocked: false, error: null };
  }

  const distance = distanceMeters(officeLat, officeLng, Number(lat), Number(lng));
  const outside = distance > radius;
  const blocked = outside && company?.geofenceStrict === true;

  return {
    distance,
    outside,
    blocked,
    error: blocked
      ? `อยู่ห่างจากที่ทำงาน ${formatDistance(distance)} (เกินรัศมี ${formatDistance(radius)} ที่บริษัทกำหนด) — ลงเวลาจากในพื้นที่ทำงานเท่านั้น`
      : null,
  };
}

/** '850 ม.' หรือ '1.2 กม.' */
export function formatDistance(meters) {
  const m = Math.round(Number(meters) || 0);
  return m >= 1000 ? `${(m / 1000).toFixed(1)} กม.` : `${m} ม.`;
}

/**
 * ตรวจพิกัดที่ส่งมาจากเบราว์เซอร์
 *
 * ความคลาดเคลื่อนที่แย่มาก (เกิน 5 กม.) แปลว่าเครื่องเดาจาก IP ไม่ใช่ GPS —
 * ยอมรับไม่ได้เพราะบอกได้แค่ว่าอยู่จังหวัดไหน ซึ่งไม่ต่างจากไม่มีพิกัดเลย
 *
 * @returns {string|null} ข้อความผิดพลาด หรือ null เมื่อผ่าน
 */
export const MAX_ACCURACY_METERS = 5000;

export function validateLocation({ lat, lng, accuracy }) {
  const latitude = Number(lat);
  const longitude = Number(lng);

  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return 'ไม่พบตำแหน่งที่ตั้ง — กรุณาอนุญาตการเข้าถึงตำแหน่งแล้วลองใหม่';
  }
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    return 'ค่าพิกัดไม่ถูกต้อง';
  }
  if (accuracy != null && Number(accuracy) > MAX_ACCURACY_METERS) {
    return 'ตำแหน่งที่ได้คลาดเคลื่อนมากเกินไป — เปิด GPS แล้วลองใหม่อีกครั้ง';
  }
  return null;
}

/**
 * อ่าน user-agent เป็นชื่ออุปกรณ์สั้น ๆ เช่น "iPhone · Safari"
 *
 * ไม่ได้พยายามแยกให้ครบทุกรุ่นเหมือนไลบรารี UA parser — สิ่งที่คนตรวจสอบอยากรู้คือ
 * "วันนี้กดจากเครื่องเดิมหรือเปล่า" ระดับ ระบบปฏิบัติการ + เบราว์เซอร์ ก็ตอบได้แล้ว
 * ส่วน user-agent เต็มยังถูกเก็บไว้ในคอลัมน์ข้าง ๆ เผื่อต้องดูละเอียดกว่านี้
 *
 * ลำดับการตรวจสำคัญ: Edge อ้างว่าเป็น Chrome และ Chrome อ้างว่าเป็น Safari
 * จึงต้องไล่จากตัวที่เจาะจงที่สุดก่อน
 */
export function describeDevice(userAgent) {
  const ua = String(userAgent ?? '');
  if (!ua) return null;

  const os =
    /iPhone/i.test(ua) ? 'iPhone'
    : /iPad/i.test(ua) ? 'iPad'
    : /Android/i.test(ua) ? 'Android'
    : /Windows/i.test(ua) ? 'Windows'
    : /Mac OS X|Macintosh/i.test(ua) ? 'Mac'
    : /Linux/i.test(ua) ? 'Linux'
    : 'อุปกรณ์อื่น';

  const browser =
    /Edg\//i.test(ua) ? 'Edge'
    : /OPR\/|Opera/i.test(ua) ? 'Opera'
    : /Line\//i.test(ua) ? 'LINE'
    : /FBAN|FBAV/i.test(ua) ? 'Facebook'
    : /Chrome\//i.test(ua) ? 'Chrome'
    : /Firefox\//i.test(ua) ? 'Firefox'
    : /Safari\//i.test(ua) ? 'Safari'
    : null;

  return browser ? `${os} · ${browser}` : os;
}

/** ลิงก์เปิดแผนที่ของพิกัดที่บันทึกไว้ */
export function mapUrlOf(lat, lng) {
  if (lat == null || lng == null) return null;
  return `https://www.google.com/maps?q=${Number(lat)},${Number(lng)}`;
}

/** ช่วงวันของเดือน 'YYYY-MM' ตามเวลาไทย ใช้กรองประวัติ */
export function monthRange(month) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(month ?? ''));
  const now = new Date();
  const year = match ? Number(match[1]) : now.getUTCFullYear();
  const monthIndex = match ? Number(match[2]) - 1 : now.getUTCMonth();

  const from = new Date(Date.UTC(year, monthIndex, 1));
  const to = new Date(Date.UTC(year, monthIndex + 1, 1));
  return { from, to, key: `${year}-${String(monthIndex + 1).padStart(2, '0')}` };
}

/** สรุปประวัติหนึ่งช่วง — ใช้ทั้งบนหน้าเว็บ ในสลิปเงินเดือน และในรายงาน */
export function summarise(rows = []) {
  const days = rows.length;
  const late = rows.filter((r) => r.status === 'late').length;
  const lateMinutes = rows.reduce((sum, r) => sum + (Number(r.lateMinutes) || 0), 0);
  const earlyLeave = rows.filter((r) => Number(r.earlyLeaveMinutes) > 0).length;
  const workedMinutes = rows.reduce((sum, r) => sum + (Number(r.workedMinutes) || 0), 0);
  const openDays = rows.filter((r) => r.checkInAt && !r.checkOutAt).length;
  const outside = rows.filter((r) => r.checkInOutside || r.checkOutOutside).length;

  return {
    days,
    late,
    onTime: days - late,
    lateMinutes,
    earlyLeave,
    workedMinutes,
    /// วันที่กดเข้าแล้วลืมกดออก — ชั่วโมงของวันนั้นนับไม่ได้ ต้องให้ฝ่ายบุคคลตามแก้
    openDays,
    outside,
  };
}
