/**
 * เพิ่มวัตถุดิบเข้าคลังหม้อโปรดทีละหลายรายการ จากข้อความที่พิมพ์บรรทัดต่อบรรทัด
 *
 *   ไข่ไก่ 10ฟอง 35บาท
 *   ชะอม 10กรัม 35บาท
 *
 * แบ่งงานกันสองชั้นโดยตั้งใจ:
 *
 *   1. **แกะบรรทัดด้วยกฎ** (parseLines) — รูปแบบ "ชื่อ จำนวนหน่วย ราคา" เป็นรูปแบบ
 *      ที่เขียนกฎได้ตรง ๆ ไม่ต้องพึ่งโมเดล ตัวเลขที่ได้จึงเชื่อถือได้เสมอและไม่มี
 *      ทางที่โมเดลจะ "แต่ง" ราคาขึ้นมาเอง ซึ่งเป็นความเสียหายจริงกับต้นทุนอาหาร
 *
 *   2. **จับคู่กับของที่มีอยู่ด้วย AI** (buildMatchSystem) — ตรงนี้ AI ช่วยได้จริง
 *      เพราะคนพิมพ์ "หมูสับ" แต่ในระบบชื่อ "เนื้อหมูบด" ซึ่งเทียบด้วยตัวอักษรไม่เจอ
 *      ถ้าไม่มี AI ตั้งค่าไว้ ระบบถอยไปใช้การเทียบชื่อแบบธรรมดา (matchByName)
 *      ซึ่งจับคู่ได้น้อยกว่าแต่ยังใช้งานได้ ไม่ใช่ปุ่มที่กดแล้วไม่มีอะไรเกิดขึ้น
 *
 * ทุกอย่างที่ AI เสนอเป็น "ข้อเสนอ" เท่านั้น — ผู้ใช้ต้องกดยืนยันทีละรายการก่อนเสมอ
 */

/** หน่วยนับที่คลังรองรับ (ตรงกับ BASE_UNITS ใน app/api/catering/materials/route.js) */
export const BULK_UNITS = ['g', 'kg', 'ml', 'l', 'pcs', 'pack'];

/**
 * คำที่คนไทยใช้เรียกหน่วย -> หน่วยฐานของระบบ
 *
 * เก็บเป็นตารางแทนการให้ AI เดา เพราะหน่วยผิดแปลว่าต้นทุนต่อหน่วยผิดตามไปด้วย
 * ทั้งสูตรอาหาร — "10 ฟอง" ที่กลายเป็น 10 กรัม ทำให้ต้นทุนไข่เพี้ยนไปพันเท่า
 */
const UNIT_WORDS = {
  g: ['g', 'gram', 'grams', 'กรัม', 'ก.', 'กร'],
  kg: ['kg', 'kgs', 'กก', 'กก.', 'กิโล', 'กิโลกรัม', 'โล'],
  ml: ['ml', 'มล', 'มล.', 'มิลลิลิตร', 'ซีซี', 'cc'],
  l: ['l', 'ltr', 'liter', 'litre', 'ลิตร', 'ล.'],
  pcs: [
    'pcs', 'pc', 'piece', 'ชิ้น', 'อัน', 'ฟอง', 'ลูก', 'ใบ', 'หัว', 'ต้น', 'ตัว',
    'ผล', 'เม็ด', 'แผ่น', 'กำ', 'มัด',
  ],
  pack: ['pack', 'แพ็ค', 'แพค', 'แพ็ก', 'ถุง', 'ขวด', 'กล่อง', 'กระป๋อง', 'ห่อ', 'ลัง', 'โหล'],
};

const UNIT_LOOKUP = (() => {
  const map = new Map();
  for (const [unit, words] of Object.entries(UNIT_WORDS)) {
    for (const w of words) map.set(w.toLowerCase(), unit);
  }
  return map;
})();

/** คำหน่วยของไทย -> หน่วยฐาน คืน null เมื่อไม่รู้จัก */
export function normaliseUnit(word) {
  const key = String(word ?? '').trim().toLowerCase().replace(/[.]/g, '');
  if (!key) return null;
  return UNIT_LOOKUP.get(key) ?? UNIT_LOOKUP.get(`${key}.`) ?? null;
}

const toNumber = (s) => {
  const n = Number(String(s ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};

/**
 * แกะข้อความหลายบรรทัดเป็นรายการ
 *
 * รับได้ทั้ง "ไข่ไก่ 10ฟอง 35บาท" · "หมูสับ 1 กก. 180" · "น้ำมัน 2ขวด 90 บาท"
 * บรรทัดที่แกะไม่ออกยังส่งกลับไปด้วยพร้อมธง `ok: false` — ให้ผู้ใช้เห็นว่าบรรทัดไหน
 * ระบบอ่านไม่เข้าใจ ดีกว่าเงียบ ๆ ตัดทิ้งแล้วเขาไม่รู้ว่าของหายไปกี่รายการ
 */
export function parseLines(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((raw) => raw.trim())
    .filter(Boolean)
    .map((line, index) => {
      // ตัดคำว่า "บาท" หรือ ฿ ท้ายบรรทัดออกก่อน แล้วค่อยหาตัวเลขสองตัวสุดท้าย
      const cleaned = line.replace(/\s*(?:บาท|฿|baht)\s*$/i, '').trim();

      // ชื่อ · จำนวน(+หน่วยติดกันหรือเว้นวรรค) · ราคา
      const m = cleaned.match(/^(.*?)[\s,]+([\d.,]+)\s*([^\d\s,]*)[\s,]+([\d.,]+)$/);
      if (!m) return { index, raw: line, ok: false, reason: 'อ่านบรรทัดนี้ไม่ออก' };

      const [, name, qtyText, unitWord, priceText] = m;
      const quantity = toNumber(qtyText);
      const totalPrice = toNumber(priceText);
      const unit = normaliseUnit(unitWord);

      if (!name.trim()) return { index, raw: line, ok: false, reason: 'ไม่พบชื่อวัตถุดิบ' };
      if (!(quantity > 0)) return { index, raw: line, ok: false, reason: 'จำนวนต้องมากกว่า 0' };
      if (!(totalPrice >= 0)) return { index, raw: line, ok: false, reason: 'ราคาไม่ถูกต้อง' };

      return {
        index,
        raw: line,
        ok: true,
        name: name.trim(),
        quantity,
        unitWord: unitWord || null,
        unit,
        totalPrice,
        // ราคาต่อหน่วย = ราคารวม ÷ จำนวน — คนซื้อของจำราคารวมที่จ่ายจริง
        // ไม่ได้จำราคาต่อหน่วย การให้กรอกราคาต่อหน่วยเองคือการบังคับให้หารในใจ
        unitCost: quantity > 0 ? round4(totalPrice / quantity) : 0,
      };
    });
}

function round4(n) {
  return Math.round((Number(n) + Number.EPSILON) * 10_000) / 10_000;
}

// -----------------------------------------------------------------------------
// จับคู่กับวัตถุดิบที่มีอยู่
// -----------------------------------------------------------------------------

/** ตัดคำฟุ่มเฟือยและช่องว่างออก เพื่อเทียบชื่อแบบหลวม ๆ */
function fold(name) {
  return String(name ?? '')
    .toLowerCase()
    .replace(/[\s\-_.()]/g, '')
    .trim();
}

/**
 * จับคู่ด้วยชื่อล้วน — ทางถอยเมื่อยังไม่ได้ตั้งค่า AI
 *
 * เทียบสามชั้น: ตรงเป๊ะ → ชื่อหนึ่งอยู่ในอีกชื่อ → ตัวอักษรซ้ำกันเกินครึ่ง
 * ไม่ได้ฉลาดเท่า AI (จับ "หมูสับ" กับ "เนื้อหมูบด" ไม่ได้) แต่ครอบกรณีที่พบบ่อยที่สุด
 * คือพิมพ์ชื่อเดิมโดยเว้นวรรคไม่เหมือนกัน
 */
export function matchByName(name, materials) {
  const target = fold(name);
  if (!target) return null;

  const exact = materials.find((m) => fold(m.name) === target);
  if (exact) return { material: exact, confidence: 'exact' };

  const contains = materials.find((m) => {
    const f = fold(m.name);
    return f.length >= 2 && (f.includes(target) || target.includes(f));
  });
  if (contains) return { material: contains, confidence: 'likely' };

  let best = null;
  for (const m of materials) {
    const score = overlap(target, fold(m.name));
    if (score > 0.6 && (!best || score > best.score)) best = { material: m, score };
  }
  return best ? { material: best.material, confidence: 'maybe' } : null;
}

/** สัดส่วนตัวอักษรที่ซ้ำกัน — พอสำหรับภาษาไทยที่ไม่มีการเว้นคำ */
function overlap(a, b) {
  if (!a || !b) return 0;
  const setB = new Set(b);
  let hit = 0;
  for (const ch of new Set(a)) if (setB.has(ch)) hit += 1;
  return hit / Math.max(new Set(a).size, new Set(b).size);
}

// -----------------------------------------------------------------------------
// ให้ AI ช่วยจับคู่และเสนอข้อมูลของใหม่
// -----------------------------------------------------------------------------

export function buildMatchSystem({ materials, categories }) {
  const list = materials
    .map((m) => `${m.id}\t${m.sku}\t${m.name}\t${m.baseUnit}`)
    .join('\n');
  const cats = categories.map((c) => `${c.id}\t${c.name}`).join('\n') || '(ยังไม่มีหมวดหมู่)';

  return `คุณคือผู้ช่วยจัดการคลังวัตถุดิบของร้านอาหารไทย

หน้าที่: จับคู่ชื่อวัตถุดิบที่พนักงานพิมพ์มา กับรายการที่มีอยู่ในระบบ
และถ้าไม่มีของที่ตรงกันจริง ๆ ให้เสนอข้อมูลสำหรับสร้างรายการใหม่

วัตถุดิบที่มีอยู่ (id, รหัส, ชื่อ, หน่วยฐาน):
${list || '(ยังไม่มีวัตถุดิบในระบบ)'}

หมวดหมู่ที่มีอยู่ (id, ชื่อ):
${cats}

หน่วยฐานที่ระบบรองรับ: ${BULK_UNITS.join(' · ')}

กติกา:
- จับคู่เมื่อ "เป็นของสิ่งเดียวกัน" เท่านั้น เช่น หมูสับ = เนื้อหมูบด, ต้นหอม = หอมต้น
  ห้ามจับคู่ของที่ใช้แทนกันไม่ได้ เช่น ไข่ไก่ ≠ ไข่เป็ด, พริกขี้หนู ≠ พริกชี้ฟ้า
- ไม่แน่ใจให้ถือว่าไม่ตรง แล้วเสนอสร้างใหม่ — สร้างรายการซ้ำแก้ทีหลังได้
  แต่รับของเข้าผิดรายการทำให้ต้นทุนของทั้งสองรายการผิดโดยไม่มีใครสังเกต
- ห้ามแก้ตัวเลขจำนวนหรือราคาที่ส่งมา ให้ส่งกลับตามเดิมทุกตัว
- ตอบเป็น JSON อย่างเดียว ไม่ต้องมีคำอธิบายหรือรั้ว \`\`\`

รูปแบบคำตอบ:
{"lines":[{"index":0,"materialId":12,"confidence":"exact|likely|maybe","reason":"สั้น ๆ"},
{"index":1,"materialId":null,"suggestion":{"name":"ชื่อที่ควรใช้","baseUnit":"g","categoryId":3,"isPerishable":true}}]}

- index ต้องตรงกับที่ส่งมา
- materialId เป็นตัวเลข id ของวัตถุดิบที่ตรง หรือ null ถ้าไม่มีของที่ตรง
- suggestion ใส่เฉพาะเมื่อ materialId เป็น null
- baseUnit ต้องเป็นหนึ่งใน ${BULK_UNITS.join(' · ')} เท่านั้น
- categoryId ใส่ id ที่เหมาะที่สุด หรือ null ถ้าไม่มีหมวดที่เข้ากัน
- isPerishable = true สำหรับของสด (ผัก เนื้อสัตว์ ไข่ นม) และ false สำหรับของแห้ง`;
}

/**
 * แกะ JSON จากคำตอบของโมเดล
 *
 * โมเดลชอบครอบด้วยรั้ว \`\`\`json แม้จะสั่งห้าม และบางครั้งมีประโยคนำหน้า —
 * ตัดรั้วออกก่อน แล้วค่อยหาวงเล็บปีกกาคู่นอกสุดถ้ายังอ่านไม่ผ่าน
 */
export function parseMatchReply(text) {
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
      if (Array.isArray(parsed?.lines)) return parsed.lines;
    } catch {
      /* ลองตัวถัดไป */
    }
  }
  return null;
}

/**
 * เดาหน่วยและความเป็นของสดจากชื่อ — ใช้เมื่อ AI ไม่พร้อมใช้งาน
 *
 * หยาบกว่า AI มาก แต่ทำให้ปุ่มยังใช้งานได้เมื่อยังไม่ได้ตั้งค่า API key และค่าที่
 * เดาผิดผู้ใช้แก้ได้ในหน้ายืนยันก่อนกดเพิ่มอยู่แล้ว
 */
export function guessNewMaterial(line) {
  const name = line.name ?? '';
  const fresh = /ผัก|หมู|ไก่|เนื้อ|ปลา|กุ้ง|ไข่|นม|ครีม|ใบ|ต้น|ชะอม|โหระพา|กะเพรา|พริก|มะเขือ|หอม|กระเทียม|ขิง|ข่า|ตะไคร้/.test(
    name
  );
  return {
    name,
    baseUnit: line.unit ?? 'pcs',
    categoryId: null,
    isPerishable: fresh,
  };
}
