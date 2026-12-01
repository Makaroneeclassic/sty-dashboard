/**
 * อ่านไฟล์เวลาเข้างานจากเครื่องสแกนนิ้ว ZKTeco (LX50 ที่ร้าน STY ใช้)
 *
 * LX50 ไม่มีพอร์ต LAN — ดึงข้อมูลด้วยแฟลชไดรฟ์ (เมนู M/OK → ข้อมูล USB → ดาวน์โหลดบันทึกเวลา)
 * ได้ไฟล์ข้อความ เช่น `1_attlog.dat` บรรทัดละหนึ่งครั้งที่สแกน:
 *
 *        1	2026-11-30 09:53:12	1	0	1	0
 *   รหัสในเครื่อง   วันเวลา (เวลาไทย)     ชนิดการยืนยัน  สถานะ ...
 *
 * รองรับไฟล์ที่เปิดใน Excel แล้วบันทึกเป็น CSV ด้วย (คั่นด้วย , หรือ ; และวันที่แบบ dd/mm/yyyy)
 * ปี พ.ศ. (> 2400) ถูกแปลงเป็น ค.ศ. ให้อัตโนมัติ
 *
 * ไม่สนคอลัมน์สถานะเข้า/ออกของเครื่อง เพราะพนักงานมักไม่ได้กดเลือกก่อนสแกน — ใช้สแกน
 * ครั้งแรกของวันเป็นเวลาเข้า และครั้งสุดท้ายเป็นเวลาออกแทน
 */

const LINE = /^\s*"?([^\s,;"]+)"?\s*[\t,; ]\s*"?(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?/;

/** สแกนห่างกันไม่ถึงเท่านี้ถือว่าเป็นการสแกนซ้ำ ไม่ใช่การออกงาน */
export const DUPLICATE_PUNCH_MINUTES = 5;

function toDate(a, b, c, hh, mm, ss) {
  let year;
  let month;
  let day;
  if (a.length === 4) {
    [year, month, day] = [Number(a), Number(b), Number(c)]; // yyyy-mm-dd
  } else {
    [day, month, year] = [Number(a), Number(b), Number(c)]; // dd/mm/yyyy
  }
  if (year < 100) year += 2000;
  if (year > 2400) year -= 543;
  if (!(month >= 1 && month <= 12 && day >= 1 && day <= 31)) return null;
  const pad = (n) => String(n).padStart(2, '0');
  const at = new Date(`${year}-${pad(month)}-${pad(day)}T${pad(hh)}:${pad(mm)}:${pad(ss ?? 0)}+07:00`);
  return Number.isNaN(at.getTime()) ? null : at;
}

/**
 * @returns {{ punches: {deviceUserId:string, at:Date}[], skipped: number }}
 */
export function parseAttlog(text) {
  const punches = [];
  let skipped = 0;
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const m = LINE.exec(raw);
    if (!m) {
      skipped += 1; // หัวตาราง หรือบรรทัดที่อ่านไม่ออก
      continue;
    }
    const at = toDate(m[2], m[3], m[4], Number(m[5]), Number(m[6]), m[7] ? Number(m[7]) : 0);
    if (!at) {
      skipped += 1;
      continue;
    }
    // รหัสในเครื่องเป็นตัวเลข บางไฟล์เติม 0 ข้างหน้า — ตัดออกให้ตรงกันทุกไฟล์
    const id = m[1].replace(/^0+(?=\d)/, '');
    punches.push({ deviceUserId: id, at });
  }
  return { punches, skipped };
}

/** วันทำงาน YYYY-MM-DD ตามเวลาไทย */
export function thaiDate(at) {
  return new Date(at.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
}

/**
 * รวมการสแกนเป็นวันละแถวต่อคน: เข้า = สแกนแรก, ออก = สแกนสุดท้าย (ถ้าห่างจากเข้าเกิน 5 นาที)
 * @returns {{ deviceUserId:string, workDate:string, checkInAt:Date, checkOutAt:Date|null, punches:number }[]}
 */
export function groupByDay(punches) {
  const map = new Map();
  for (const p of punches) {
    const key = `${p.deviceUserId}|${thaiDate(p.at)}`;
    const row = map.get(key) ?? { deviceUserId: p.deviceUserId, workDate: thaiDate(p.at), first: p.at, last: p.at, punches: 0 };
    if (p.at < row.first) row.first = p.at;
    if (p.at > row.last) row.last = p.at;
    row.punches += 1;
    map.set(key, row);
  }
  return [...map.values()]
    .map((r) => ({
      deviceUserId: r.deviceUserId,
      workDate: r.workDate,
      checkInAt: r.first,
      checkOutAt: r.last - r.first >= DUPLICATE_PUNCH_MINUTES * 60_000 ? r.last : null,
      punches: r.punches,
    }))
    .sort((a, b) => a.workDate.localeCompare(b.workDate) || a.deviceUserId.localeCompare(b.deviceUserId, 'en', { numeric: true }));
}
