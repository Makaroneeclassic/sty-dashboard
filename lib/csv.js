/**
 * ส่งออกข้อมูลเป็นไฟล์ CSV ที่ Excel ภาษาไทยเปิดแล้วอ่านออก
 *
 * สองเรื่องที่ทำให้ CSV ภาษาไทยพังบน Excel เป็นประจำ และแก้ไว้ที่นี่ทั้งคู่:
 *
 *   1. **BOM** — Excel บนวินโดวส์เดาการเข้ารหัสจากไบต์แรก ไม่มี BOM แล้วมันจะ
 *      อ่านเป็น cp874/ANSI แล้วภาษาไทยกลายเป็นตัวยึกยือทันที
 *   2. **ตัวเลขที่ขึ้นต้นด้วยศูนย์** — เบอร์โทร 081-… หรือเลขบัญชี ถ้าปล่อยเป็น
 *      ตัวเลขล้วน Excel จะตัดศูนย์หน้าทิ้ง จึงต้องบังคับให้เป็นข้อความ
 *
 * ใช้ CSV ไม่ใช่ .xlsx เพราะไม่ต้องพึ่งไลบรารีนอก เปิดได้ทั้ง Excel, Google Sheets
 * และ Numbers และทีมบัญชีนำเข้าโปรแกรมบัญชีได้ตรง ๆ
 */

/** ค่าหนึ่งช่องที่ปลอดภัยสำหรับ CSV */
function cell(value) {
  if (value == null) return '';

  if (value instanceof Date) return formatDateTime(value);

  if (typeof value === 'boolean') return value ? 'ใช่' : 'ไม่';

  const text = String(value);

  // ป้องกัน CSV injection — ช่องที่ขึ้นต้นด้วย = + - @ ถูก Excel ตีความเป็นสูตร
  // ไฟล์ที่ส่งให้คนอื่นเปิดจึงกลายเป็นช่องทางรันคำสั่งได้ถ้าไม่กัน
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;

  if (/["\n\r,]/.test(safe)) return `"${safe.replace(/"/g, '""')}"`;
  return safe;
}

/** เลขที่ต้องคงศูนย์หน้าไว้ (เบอร์โทร เลขบัญชี เลขประจำตัวผู้เสียภาษี) */
export function asText(value) {
  if (value == null || value === '') return '';
  // ="0812345678" เป็นรูปแบบที่ Excel ยอมรับว่าเป็นข้อความแน่นอน
  return `="${String(value).replace(/"/g, '')}"`;
}

/** 25/08/2569 14:30 — รูปแบบเดียวกับที่ใช้บนหน้าจอ */
export function formatDateTime(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const th = new Date(d.getTime() + 7 * 3600_000);
  const dd = String(th.getUTCDate()).padStart(2, '0');
  const mm = String(th.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = th.getUTCFullYear() + 543;
  const hh = String(th.getUTCHours()).padStart(2, '0');
  const mi = String(th.getUTCMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
}

/** 25/08/2569 — ใช้กับคอลัมน์ที่เป็นวันที่ล้วน */
export function formatDate(value) {
  return formatDateTime(value).split(' ')[0] ?? '';
}

/**
 * สร้างเนื้อไฟล์ CSV
 *
 * @param {Array<object>} rows
 * @param {Array<{key: string, label: string, map?: (row: object) => any}>} columns
 */
export function toCsv(rows, columns) {
  const head = columns.map((c) => cell(c.label)).join(',');
  const body = rows.map((row) =>
    columns.map((c) => cell(c.map ? c.map(row) : row[c.key])).join(',')
  );
  // \r\n เพราะ Excel รุ่นเก่าบนวินโดวส์ยังต้องการแบบนั้น
  return `\uFEFF${[head, ...body].join('\r\n')}\r\n`;
}

/** ชื่อไฟล์ที่มีวันที่กำกับ เพื่อไม่ให้ทับกันในโฟลเดอร์ดาวน์โหลด */
export function fileNameOf(prefix, extra) {
  const now = new Date(Date.now() + 7 * 3600_000);
  const stamp = now.toISOString().slice(0, 10).replace(/-/g, '');
  return [prefix, extra, stamp].filter(Boolean).join('-') + '.csv';
}

/** Response พร้อมดาวน์โหลด — ตั้งหัวให้เบราว์เซอร์เซฟเป็นไฟล์ ไม่ใช่เปิดในแท็บ */
export function csvResponse(csv, filename) {
  return new Response(csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      // ใส่ทั้งแบบ ascii และ UTF-8 เพราะชื่อไฟล์ภาษาไทยต้องใช้ filename*
      'content-disposition': `attachment; filename="${asciiName(filename)}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'cache-control': 'no-store',
    },
  });
}

function asciiName(name) {
  // ตัดอักขระที่ไม่ใช่ ascii ออกสำหรับเบราว์เซอร์เก่าที่ไม่รู้จัก filename*
  const cleaned = name.replace(/[^\x20-\x7E]/g, '').replace(/["\\]/g, '');
  return cleaned.replace(/^[-\s]+/, '') || 'export.csv';
}
