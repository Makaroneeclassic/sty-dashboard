/**
 * สายธุรกิจของเอกสารขาย — ใบเสนอราคาใบนี้เป็นของธุรกิจไหน
 *
 * ทำไมต้องมี: แต่ละโมดูลเปิดงานจากใบเสนอราคา (รถตู้เปิดทริป · หม้อโปรดเปิดออเดอร์ ·
 * สถานที่เปิดการจอง · เอเจนซี่เปิดโครงการ) ถ้ารายการที่ให้เลือกรวมทุกใบของทั้งกลุ่ม
 * บริษัท คนจะเผลอเปิดออเดอร์อาหารจากใบเสนอราคาค่าเช่ารถ แล้วรายได้ไปลงผิดสายธุรกิจ
 *
 * การเดาจากคำใช้ **คำสำคัญที่ต่างกันจริง** ของแต่ละธุรกิจ ไม่ใช่ AI — เพราะต้องเดา
 * ได้ทันทีตอนพิมพ์ในฟอร์ม โดยไม่ต้องรอเรียกโมเดล และผลลัพธ์ต้องอธิบายได้ว่าทำไม
 * (ส่วนตอนให้ AI ร่างใบ โมเดลจะเป็นคนบอกมาเอง แล้วใช้ตัวนี้เป็นตัวสำรอง)
 *
 * เดาผิดได้ — ทุกที่ที่ใช้ค่านี้ให้คนแก้ทับได้เสมอ
 */

import { isDisabledPermission } from './rbac.js';

/** ทุกสายธุรกิจที่โค้ดรู้จัก — รวมสายของโมดูลที่ปิดอยู่ (ใช้ภายในไฟล์นี้) */
const ALL_BUSINESS_LINES = {
  // ร้าน STY — บิลจากหน้า POS (lib/pos.js) และเอกสารขายสินค้าทั่วไป
  shop: {
    key: 'shop',
    label: 'ร้านค้า (ขายสินค้า)',
    short: 'ร้านค้า',
    href: '/pos',
    tone: 'badge-ok',
    hint: 'ขายปั๊มน้ำ อะไหล่ อุปกรณ์ หน้าร้านหรือส่งลูกค้า',
    module: 'pos.',
  },
  van: {
    module: 'van.',
    key: 'van',
    label: 'รถตู้ (thenext vip)',
    short: 'รถตู้',
    href: '/van',
    tone: 'badge-info',
    hint: 'เช่ารถตู้พร้อมคนขับ รับส่งสนามบิน ทัวร์ต่างจังหวัด',
  },
  catering: {
    module: 'catering.',
    key: 'catering',
    label: 'หม้อโปรด (อาหารปิ่นโต)',
    short: 'หม้อโปรด',
    href: '/catering',
    tone: 'badge-ok',
    hint: 'ขายอาหาร จัดเลี้ยง ปิ่นโต ชุดอาหารกล่อง',
  },
  venue: {
    module: 'venue.',
    key: 'venue',
    label: 'สถานที่ให้เช่า',
    short: 'สถานที่',
    href: '/venue',
    tone: 'badge-brand',
    hint: 'ให้เช่าสถานที่จัดงาน ปาร์ตี้ กองถ่าย',
  },
  agency: {
    module: 'project.',
    key: 'agency',
    label: 'เอเจนซี่การตลาด',
    short: 'เอเจนซี่',
    href: '/projects',
    tone: 'badge-warn',
    hint: 'คอนเทนต์ ยิงแอด ถ่ายวิดีโอ ดูแลเพจ',
  },
  film: {
    module: 'film.',
    key: 'film',
    label: 'ฟิล์มดอทคอม (ติดฟิล์มอาคาร)',
    short: 'ฟิล์ม',
    href: '/film',
    tone: 'badge-violet',
    hint: 'ติดฟิล์มกรองแสงอาคาร คอนโด บ้าน ออฟฟิศ',
  },
};

/**
 * สายธุรกิจที่ใช้ได้ในระบบนี้ — ตัดสายของโมดูลที่ปิดไว้ใน lib/rbac.js ออก
 * ทุกหน้าที่ให้เลือกสายธุรกิจ (ฟอร์มเอกสารขาย ผู้ช่วย AI ศูนย์ต้นทุน สัญญา) อ่านจากตัวนี้
 * จึงไม่มีชื่อธุรกิจที่บริษัทไม่ได้ทำโผล่ขึ้นมา
 */
export const BUSINESS_LINES = Object.fromEntries(
  Object.entries(ALL_BUSINESS_LINES).filter(([, line]) => line.module === 'pos.' || !isDisabledPermission(line.module))
);

/** โมดูลที่เปิดงานจากใบเสนอราคา -> สายธุรกิจของใบที่เลือกได้ */
export const MODULE_TO_LINE = {
  van: 'van',
  catering: 'catering',
  venue: 'venue',
  project: 'agency',
};

/**
 * คำสำคัญของแต่ละสาย พร้อมน้ำหนัก
 *
 * คำที่น้ำหนัก 3 คือคำที่เจอแล้วแทบไม่ต้องดูอย่างอื่น (เช่น "คาร์ซีท" มีแต่งานรถ)
 * ส่วนน้ำหนัก 1 คือคำที่ช่วยยืนยันแต่ธุรกิจอื่นก็ใช้ได้ (เช่น "จัดส่ง")
 */
const KEYWORDS = {
  van: [
    [3, ['รถตู้', 'คาร์ซีท', 'คนขับ', 'สนามบิน', 'สุวรรณภูมิ', 'ดอนเมือง', 'alphard', 'commuter', 'hiace']],
    [2, ['รับส่ง', 'รับ-ส่ง', 'เช่ารถ', 'ค่าน้ำมัน', 'ทางด่วน', 'เที่ยว', 'ไป-กลับ', 'ไปกลับ', 'ทัวร์']],
    [1, ['เดินทาง', 'ผู้โดยสาร', 'ต่างจังหวัด', 'รับที่', 'ส่งที่']],
  ],
  catering: [
    [3, ['ปิ่นโต', 'หม้อโปรด', 'จัดเลี้ยง', 'อาหารกล่อง', 'ข้าวกล่อง', 'บุฟเฟ่ต์', 'บุฟเฟต์', 'catering']],
    [2, ['อาหาร', 'เมนู', 'ครัว', 'เบรก', 'coffee break', 'ของว่าง', 'เครื่องดื่ม', 'ชุดอาหาร']],
    [1, ['ที่นั่ง', 'แขก', 'มื้อ', 'จัดส่ง']],
  ],
  venue: [
    [3, ['เช่าสถานที่', 'ค่าสถานที่', 'ห้องจัดเลี้ยง', 'สตูดิโอ', 'กองถ่าย', 'private party', 'venue']],
    [2, ['สถานที่', 'ห้องประชุม', 'ลานกิจกรรม', 'เช่าพื้นที่', 'ต่อชั่วโมง', 'ต่อวัน', 'มัดจำสถานที่']],
    [1, ['จัดงาน', 'อีเวนต์', 'ตกแต่ง', 'เวที']],
  ],
  film: [
    [3, ['ฟิล์มกรองแสง', 'ติดฟิล์ม', 'ฟิล์มอาคาร', 'ฟิล์มดอทคอม', 'nano ceramic', 'sputtering', 'window film']],
    [2, ['ฟิล์ม', 'กรองแสง', 'ลอกฟิล์ม', 'ตร.ฟ.', 'ตารางฟุต', 'ceramic', 'กันความร้อน']],
    [1, ['กระจก', 'หน้าต่าง', 'นั่งร้าน']],
  ],
  agency: [
    [3, ['ยิงแอด', 'ยิงโฆษณา', 'คอนเทนต์', 'content', 'seo', 'แบรนดิ้ง', 'branding', 'เอเจนซี่', 'ดูแลเพจ']],
    [2, ['โฆษณา', 'ตัดต่อ', 'ถ่ายวิดีโอ', 'ถ่ายภาพ', 'โซเชียล', 'facebook', 'tiktok', 'instagram', 'แคมเปญ']],
    [1, ['การตลาด', 'โพสต์', 'รีวิว', 'กราฟิก', 'วิดีโอ']],
  ],
};

/**
 * เดาสายธุรกิจจากข้อความของเอกสาร
 *
 * @param {string|{items?: Array, customerName?: string, notes?: string, terms?: string, title?: string}} input
 * @returns {{line: string|null, score: number, confident: boolean, matched: string[], scores: object}}
 */
export function detectBusinessLine(input) {
  const text = normalise(textOf(input));
  if (!text) return { line: null, score: 0, confident: false, matched: [], scores: {} };

  const scores = {};
  const matched = {};

  for (const [line, groups] of Object.entries(KEYWORDS)) {
    if (!BUSINESS_LINES[line]) continue; // ไม่เดาเป็นธุรกิจที่ปิดไว้
    scores[line] = 0;
    matched[line] = [];
    for (const [weight, words] of groups) {
      for (const word of words) {
        if (text.includes(normalise(word))) {
          scores[line] += weight;
          matched[line].push(word);
        }
      }
    }
  }

  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  if (!ranked.length) return { line: null, score: 0, confident: false, matched: [], scores };
  const [topLine, topScore] = ranked[0];
  const runnerUp = ranked[1]?.[1] ?? 0;

  if (topScore === 0) return { line: null, score: 0, confident: false, matched: [], scores };

  return {
    line: topLine,
    score: topScore,
    // มั่นใจเมื่อชนะขาด — คะแนนถึง 3 และทิ้งอันดับสองอย่างน้อย 2 แต้ม
    // ใบที่พูดถึงหลายธุรกิจ (เช่า "สถานที่พร้อมอาหาร") จึงไม่ถูกตัดสินแทนคน
    confident: topScore >= 3 && topScore - runnerUp >= 2,
    matched: matched[topLine],
    scores,
  };
}

/** ป้ายชื่อสั้น ๆ ของสาย — ใช้ตอนแสดงผล */
export function labelOfLine(line) {
  return BUSINESS_LINES[line]?.label ?? 'ยังไม่ระบุธุรกิจ';
}

export function isBusinessLine(value) {
  return Boolean(BUSINESS_LINES[value]);
}

/** รวมข้อความทั้งใบให้เป็นก้อนเดียวสำหรับหาคำสำคัญ */
function textOf(input) {
  if (typeof input === 'string') return input;
  if (!input || typeof input !== 'object') return '';
  return [
    input.title,
    input.customerName,
    input.notes,
    input.terms,
    input.eventDescription,
    ...(input.items ?? []).map((i) => [i.name, i.description, i.unitLabel].filter(Boolean).join(' ')),
  ]
    .filter(Boolean)
    .join(' \n ');
}

function normalise(text) {
  return String(text ?? '').toLowerCase().replace(/\s+/g, ' ');
}
