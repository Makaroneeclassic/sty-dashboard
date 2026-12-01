/**
 * ผู้ช่วยร่างใบเสนอราคา
 *
 * ผู้ใช้พิมพ์รายละเอียดงานเป็นภาษาพูด (ลูกค้าใคร งานอะไร เงื่อนไขชำระยังไง)
 * แล้วโมเดลแปลงเป็นโครงเอกสารที่ระบบใช้ต่อได้
 *
 * หลักที่ยึด: **โมเดลไม่ได้บันทึกอะไรลงฐานข้อมูล** — คืนแค่ร่างให้คนตรวจก่อนกดสร้าง
 * เอกสารการเงินที่ออกไปหาลูกค้าโดยไม่มีคนดูสักครั้งเป็นความเสี่ยงที่ไม่คุ้มกับ
 * ความสะดวกที่ได้ และตัวเลขที่โมเดลอ่านผิดหนึ่งหลักคือใบเสนอราคาที่ผิดจริง
 *
 * **VAT ไม่ได้มาจากสิ่งที่พิมพ์** — มาจากโปรไฟล์บริษัท (จด VAT ไหม กี่ % ราคารวม
 * VAT แล้วหรือยัง หัก ณ ที่จ่ายกี่ %) เหมือนฟอร์มที่กรอกมือ ผู้ใช้จึงไม่ต้องพิมพ์
 * เรื่องภาษีทุกครั้ง และไม่มีทางพิมพ์ให้ขัดกับสิ่งที่ตั้งไว้ที่หน้าตั้งค่าบริษัท
 * โมเดลจะใส่ค่า VAT มาก็ต่อเมื่อผู้ใช้พูดถึงเองเท่านั้น
 *
 * โมเดลไม่ได้คิดยอดรวมเอง — คืนแค่รายการกับราคาต่อหน่วย ส่วนการรวมเงิน VAT
 * และหัก ณ ที่จ่าย คิดด้วย lib/tax.js เหมือนเอกสารที่กรอกมือทุกใบ
 */

import { BUSINESS_LINES, isBusinessLine } from '../business-line.js';

/**
 * ตัวอย่างที่แสดงในช่องพิมพ์ ให้ผู้ใช้เห็นว่าพิมพ์แบบไหนได้ผลดี
 *
 * ไม่มีบรรทัด VAT โดยตั้งใจ — ค่าภาษีมาจากโปรไฟล์บริษัท การใส่ไว้ในตัวอย่างทำให้
 * คนเข้าใจว่าต้องพิมพ์เองทุกครั้ง และถ้าพิมพ์ไม่ตรงกับที่ตั้งไว้ก็จะได้เอกสารที่
 * ภาษีไม่ตรงกับบริษัทจริง
 */
export const QUOTATION_PROMPT_EXAMPLE = `บริษัทที่เสนอ: ออร์บิท โซไซตี้
ลูกค้า: คุณสมชาย ใจดี · 081-234-5678 · 99/1 ถ.สุขุมวิท กรุงเทพฯ
รายการ:
1. รับ-ส่งสนามบินสุวรรณภูมิ 1 เที่ยว 2,500 บาท
เงื่อนไข: ชำระมัดจำ 50%
หมายเหตุ: ลูกค้ามีเด็กเล็ก ต้องเตรียมคาร์ซีท
บันทึกภายใน: ลูกค้าซีเรียสเรื่องเวลา ให้คนขับถึงก่อน 30 นาที`;

/** คำสั่งระบบ — เขียนแยกไว้เพื่อให้แก้ถ้อยคำได้โดยไม่ต้องแตะ route */
/**
 * ชนิดเอกสารที่ AI ร่างให้ได้
 *
 * มีสองแบบเพราะเป็นสองจังหวะของงานเดียวกัน — เสนอราคาก่อนตกลง แล้วเรียกเก็บ
 * หลังตกลง คนกรอกรู้อยู่แล้วว่ากำลังทำอันไหน ระบบจึงถามแทนที่จะเดา
 */
export const AI_DRAFT_DOC_TYPES = {
  quotation: {
    label: 'ใบเสนอราคา',
    hint: 'เสนอราคาให้ลูกค้าพิจารณา ยังไม่เรียกเก็บเงิน',
    role: 'ใบเสนอราคา',
    dateField: 'validDays',
    dateHint: '"validDays": จำนวนวันที่ยืนราคา หรือ null',
  },
  invoice: {
    label: 'ใบแจ้งหนี้',
    hint: 'ตกลงกันแล้ว เรียกเก็บเงินตามงวด',
    role: 'ใบแจ้งหนี้',
    dateField: 'creditDays',
    dateHint: '"validDays": จำนวนวันเครดิต (กี่วันครบกำหนดชำระ) หรือ null',
  },
};

export function buildSystem({ companies, docType = 'quotation' }) {
  const companyList = companies.map((c) => `- ${c.code}: ${c.name} — ${vatSummary(c)}`);
  const lineList = Object.values(BUSINESS_LINES).map((l) => `- ${l.key}: ${l.label} — ${l.hint}`);
  const spec = AI_DRAFT_DOC_TYPES[docType] ?? AI_DRAFT_DOC_TYPES.quotation;

  return [
    `คุณคือผู้ช่วยจัดทำ${spec.role}ของบริษัทไทย`,
    /**
     * บอกชนิดเอกสารให้ AI รู้ เพราะสำนวนของสองใบนี้ต่างกันจริง
     * ใบเสนอราคาพูดแบบ "ขอเสนอราคา ยืนราคา N วัน" ส่วนใบแจ้งหนี้พูดแบบ
     * "ขอเรียกเก็บ กำหนดชำระภายใน N วัน" — ใช้สำนวนผิดใบคนอ่านสะดุดทันที
     */
    `เอกสารที่กำลังร่างคือ "${spec.label}" — ${spec.hint}`,
    `เงื่อนไขและหมายเหตุให้ใช้สำนวนของ${spec.label}`,
    `ช่องวันที่: ${spec.dateHint}`,
    'อ่านข้อความที่ผู้ใช้พิมพ์ แล้วสรุปออกมาเป็น JSON ตามโครงสร้างด้านล่างเท่านั้น',
    'ห้ามอธิบาย ห้ามใส่ข้อความอื่นนอก JSON และห้ามครอบด้วย markdown code fence',
    '',
    'โครงสร้าง:',
    '{',
    '  "companyCode": "รหัสบริษัทที่ออกเอกสาร หรือ null ถ้าไม่ระบุ",',
    '  "businessLine": "สายธุรกิจของงานนี้ (van | catering | venue | agency) หรือ null ถ้าดูไม่ออก",',
    '  "customerName": "ชื่อลูกค้า",',
    '  "customerPhone": "เบอร์โทร หรือ null",',
    '  "customerAddress": "ที่อยู่ หรือ null",',
    '  "customerTaxId": "เลขผู้เสียภาษี 13 หลัก หรือ null",',
    '  "contactPerson": "ชื่อผู้ติดต่อ หรือ null",',
    '  "items": [{ "name": "ชื่อรายการ", "quantity": 1, "unitLabel": "หน่วยนับ", "unitPrice": 0 }],',
    '  "vatMode": "ใส่ค่าเมื่อผู้ใช้พูดถึง VAT เองเท่านั้น (none | exclusive | inclusive) ไม่งั้น null",',
    '  "vatRate": "ตัวเลข % ที่ผู้ใช้ระบุ หรือ null",',
    '  "depositPercent": "ตัวเลข % มัดจำ หรือ null",',
    '  "withholdingRate": "ตัวเลข % หัก ณ ที่จ่ายที่ผู้ใช้ระบุ หรือ null",',
    `  ${spec.dateHint},`,
    '  "terms": "เงื่อนไขการชำระเงินและอื่น ๆ หรือ null",',
    '  "notes": "หมายเหตุที่ลูกค้าเห็นบนเอกสาร หรือ null",',
    '  "internalNotes": "บันทึกภายในที่ลูกค้าไม่เห็น หรือ null",',
    '  "warnings": ["สิ่งที่ผู้ใช้ไม่ได้ระบุและควรตรวจก่อนส่ง"]',
    '}',
    '',
    'กติกา:',
    // บรรทัดเกริ่นนำอย่างเดียวไม่พอ — โมเดลยึดตามหมวดกติกาและคำอธิบายในสคีมา
    // มากกว่า ทดสอบแล้วใบแจ้งหนี้ยังได้เงื่อนไข "ยืนราคา 7 วัน" แบบใบเสนอราคา
    `- เอกสารนี้คือ **${spec.label}** — เงื่อนไข (terms) และหมายเหตุต้องใช้สำนวนของ${spec.label}`,
    docType === 'invoice'
      ? '- ใบแจ้งหนี้: ห้ามเขียนว่า "ยืนราคา" หรือ "ขอเสนอราคา" — ใช้ "กำหนดชำระภายใน N วัน" แทน'
      : '- ใบเสนอราคา: เขียนได้ว่า "ยืนราคา N วันนับจากวันที่ออกเอกสาร"',
    // ผู้ใช้ตั้ง VAT ไว้ที่โปรไฟล์บริษัทแล้ว การให้โมเดลเดาซ้ำมีแต่จะทำให้ใบที่ออก
    // จากบริษัทเดียวกันคิดภาษีไม่เหมือนกันเพราะคนพิมพ์คนละแบบ
    '- **ห้ามเดาเรื่อง VAT** ระบบใช้ค่าตั้งต้นภาษีของบริษัทที่เลือกอยู่แล้ว',
    '  ถ้าผู้ใช้ไม่ได้พูดถึง VAT ให้ vatMode และ vatRate เป็น null',
    `- ถ้าผู้ใช้พูดถึงเอง: "รวม VAT แล้ว" = inclusive · "ไม่รวม VAT" หรือ "บวก VAT" = exclusive · "ไม่มี VAT" = none`,
    '- ถ้าผู้ใช้ระบุ VAT ขัดกับค่าที่บริษัทนั้นตั้งไว้ ให้ใส่ตามที่ผู้ใช้บอก แล้วเขียนเตือนไว้ใน warnings',
    '- ราคาที่ผู้ใช้บอกให้ใส่ที่ unitPrice เสมอ อย่าคูณจำนวนให้ล่วงหน้า',
    '- อย่าคิดยอดรวม ภาษี หรือยอดสุทธิ — ระบบคิดเอง',
    '- ห้ามแต่งราคาที่ผู้ใช้ไม่ได้บอก ถ้าไม่มีราคาให้ใส่ 0 แล้วเขียนเตือนไว้ใน warnings',
    '- ชื่อรายการให้เขียนเป็นภาษาไทยแบบที่ลูกค้าอ่านแล้วเข้าใจ',
    '- "หมายเหตุ" คือข้อความที่พิมพ์อยู่บนเอกสารให้ลูกค้าอ่าน ส่วน "บันทึกภายใน"',
    '  "โน้ตภายใน" หรือ "ลูกค้าไม่เห็น" ให้ลง internalNotes ห้ามเอาไปปนกับ notes',
    // สายธุรกิจตัดสินว่าใบนี้จะถูกหยิบไปเปิดงานในโมดูลไหนได้ เดาผิดแล้วคนแก้ทีหลังได้
    // แต่การเดามั่วแย่กว่าการตอบ null เพราะใบจะไปโผล่ผิดที่โดยไม่มีใครสังเกต',
    '- ดูจาก **รายการที่ขาย** เป็นหลักว่าเป็นสายธุรกิจไหน ไม่ใช่ดูจากชื่อลูกค้า',
    '- ถ้าใบเดียวมีหลายสาย ให้เลือกสายที่มียอดเงินมากที่สุด',
    '- ถ้าดูไม่ออกจริง ๆ ให้ businessLine เป็น null แล้วเขียนเตือนไว้ใน warnings',
    lineList.length > 0 ? `\nสายธุรกิจที่มีในกลุ่มบริษัทนี้:\n${lineList.join('\n')}` : '',
    companyList.length > 0 ? `\nบริษัทที่ออกเอกสารได้:\n${companyList.join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** สรุปค่าภาษีของบริษัทเป็นข้อความสั้น ๆ ให้โมเดลรู้ว่าใบนี้จะคิดภาษียังไง */
function vatSummary(company) {
  if (!company.vatRegistered) return 'ไม่จด VAT (เอกสารไม่มีภาษีมูลค่าเพิ่ม)';
  const rate = Number(company.vatRate ?? 7);
  const mode = company.priceIncludesVat ? 'ราคารวม VAT แล้ว' : 'ราคายังไม่รวม VAT';
  const wht = company.withholdingRate ? ` · หัก ณ ที่จ่าย ${Number(company.withholdingRate)}%` : '';
  return `จด VAT ${rate}% · ${mode}${wht}`;
}

/**
 * แกะ JSON ออกจากคำตอบของโมเดล
 *
 * โมเดลชอบครอบด้วย ```json แม้จะสั่งห้ามไว้ และบางครั้งมีประโยคนำหน้า
 * จึงตัดรั้วออกก่อน แล้วค่อยหาวงเล็บปีกกาคู่นอกสุดถ้ายัง parse ไม่ผ่าน
 */
export function parseDraft(text) {
  const cleaned = String(text ?? '')
    .replace(/^\s*```(?:json)?/i, '')
    .replace(/```\s*$/, '')
    .trim();

  const candidates = [cleaned];
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start !== -1 && end > start) candidates.push(cleaned.slice(start, end + 1));

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object') return normaliseDraft(parsed);
    } catch {
      /* ลองตัวถัดไป */
    }
  }
  return null;
}

const VAT_MODES = ['none', 'exclusive', 'inclusive'];

/**
 * ทำให้ร่างอยู่ในรูปที่ระบบใช้ต่อได้ และตัดสิ่งที่โมเดลแต่งเกินออก
 *
 * ค่าที่เพี้ยน (จำนวนติดลบ ราคาเป็นข้อความ vatMode ที่ไม่รู้จัก) ถูกดันกลับเป็น
 * ค่าปลอดภัยแทนที่จะปฏิเสธทั้งร่าง — ผู้ใช้ยังต้องตรวจก่อนกดสร้างอยู่ดี
 * และร่างที่มีช่องผิดหนึ่งช่องยังมีประโยชน์กว่าข้อความว่า "ไม่สำเร็จ"
 */
export function normaliseDraft(raw) {
  const items = Array.isArray(raw.items) ? raw.items : [];

  return {
    companyCode: str(raw.companyCode),
    // รับเฉพาะสายธุรกิจที่มีจริง — โมเดลชอบตอบเป็นคำไทยหรือชื่อที่คิดขึ้นเอง
    businessLine: isBusinessLine(raw.businessLine) ? raw.businessLine : null,
    customerName: str(raw.customerName) ?? '',
    customerPhone: str(raw.customerPhone),
    customerAddress: str(raw.customerAddress),
    customerTaxId: str(raw.customerTaxId),
    contactPerson: str(raw.contactPerson),
    items: items
      .filter((i) => str(i?.name))
      .map((i) => ({
        name: str(i.name),
        quantity: positive(i.quantity, 1),
        unitLabel: str(i.unitLabel) ?? 'รายการ',
        unitPrice: positive(i.unitPrice, 0),
      })),
    vatMode: VAT_MODES.includes(raw.vatMode) ? raw.vatMode : null,
    vatRate: positive(raw.vatRate, null),
    depositPercent: percent(raw.depositPercent),
    withholdingRate: percent(raw.withholdingRate),
    validDays: raw.validDays == null ? null : Math.max(0, Math.trunc(Number(raw.validDays) || 0)) || null,
    terms: str(raw.terms),
    notes: str(raw.notes),
    internalNotes: str(raw.internalNotes),
    warnings: Array.isArray(raw.warnings) ? raw.warnings.map(String).filter(Boolean).slice(0, 6) : [],
  };
}

/** เตือนสิ่งที่ควรตรวจ ก่อนคนกดสร้างเอกสารจริง */
export function draftWarnings(draft) {
  const out = [...(draft.warnings ?? [])];
  if (!draft.customerName) out.push('ไม่พบชื่อลูกค้า — กรอกก่อนสร้างเอกสาร');
  if (draft.items.length === 0) out.push('ไม่พบรายการสินค้าหรือบริการ');
  if (draft.items.some((i) => !i.unitPrice)) out.push('มีรายการที่ยังไม่มีราคา — ตรวจก่อนส่งให้ลูกค้า');
  // ไม่เตือนเรื่อง VAT ที่ไม่ได้ระบุอีกแล้ว — การใช้ค่าตั้งต้นของบริษัทคือทางปกติ
  // ไม่ใช่ข้อบกพร่อง ร่างที่ขึ้นเตือนทุกใบทำให้คนเลิกอ่านคำเตือนที่สำคัญจริง
  return out;
}

function str(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  return text ? text : null;
}

function positive(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function percent(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 && n <= 100 ? n : null;
}
