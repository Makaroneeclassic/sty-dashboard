/**
 * เมนู/เซตอาหารของหม้อโปรด — ทะเบียนเมนู และการสรุปยอดขายรายเมนู
 *
 * ทำไมต้องมีทะเบียนเมนู ทั้งที่ออเดอร์พิมพ์ชื่อรายการเองก็ได้:
 * ชื่อที่พิมพ์เองเพี้ยนได้ทุกครั้ง ("ปิ่นโตชุดเล็ก", "ชุดเล็ก 3 อย่าง", "ปิ่นโต S")
 * รายงานที่รวมยอดตามชื่อจึงนับเมนูเดียวกันเป็นหลายเมนู และวิเคราะห์การตลาดไม่ได้เลย
 * การผูก orderItem.menuId ไว้ตอนเปิดออเดอร์ทำให้ยอดขายรายเมนูรวมได้ถูกต้อง
 * ต่อให้ชื่อบนใบเสนอราคาจะสะกดต่างกัน
 *
 * ไฟล์นี้ถูก import ทั้งฝั่งเซิร์ฟเวอร์และเบราว์เซอร์ จึงห้ามพึ่ง prisma หรือ node API
 */

/** ช่วงเวลาที่สรุปยอดได้ */
export const SALES_PERIODS = [
  { key: 'day', label: 'รายวัน', days: 30 },
  { key: 'week', label: 'รายสัปดาห์', days: 84 },
  { key: 'month', label: 'รายเดือน', days: 365 },
];

export const DEFAULT_PERIOD = 'day';

export function periodSpec(period) {
  return SALES_PERIODS.find((p) => p.key === period) ?? SALES_PERIODS[0];
}

// ---------- ทะเบียนเมนู -------------------------------------------------------

/** ช่องที่แก้ได้จากฟอร์ม — กัน mass assignment ที่จะเผลอเขียนทับต้นทุนที่คำนวณจากสูตร */
export function menuFieldsOf(body = {}) {
  const text = (v, max) => {
    const s = String(v ?? '').trim();
    return s ? s.slice(0, max) : null;
  };
  const num = (v) => {
    if (v === '' || v == null) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };

  return {
    name: text(body.name, 128),
    description: text(body.description, 2000),
    unitPrice: num(body.unitPrice) ?? 0,
    unitLabel: text(body.unitLabel, 32) ?? 'ชุด',
    servingSize: text(body.servingSize, 64),
    prepTimeMinutes: num(body.prepTimeMinutes),
    cookTimeMinutes: num(body.cookTimeMinutes),
    estimatedCost: num(body.estimatedCost),
    categoryId: body.categoryId ? Number(body.categoryId) : null,
    isActive: body.isActive === undefined ? true : Boolean(body.isActive),
  };
}

/** คืนข้อความผิดพลาด หรือ null ถ้าผ่าน */
export function validateMenu(fields) {
  if (!fields.name) return 'กรุณากรอกชื่อเมนู';
  if (!(fields.unitPrice > 0)) return 'กรุณากรอกราคาต่อหน่วยให้มากกว่า 0';
  if (fields.estimatedCost != null && fields.estimatedCost < 0) return 'ต้นทุนต่อหน่วยติดลบไม่ได้';
  if (fields.estimatedCost != null && fields.estimatedCost > fields.unitPrice) {
    return 'ต้นทุนต่อหน่วยสูงกว่าราคาขาย — ตรวจตัวเลขอีกครั้ง';
  }
  for (const [key, label] of [['prepTimeMinutes', 'เวลาเตรียม'], ['cookTimeMinutes', 'เวลาปรุง']]) {
    if (fields[key] != null && (fields[key] < 0 || fields[key] > 1440)) {
      return `${label}ต้องอยู่ระหว่าง 0–1440 นาที`;
    }
  }
  return null;
}

/**
 * กำไรต่อหน่วยเป็นเปอร์เซ็นต์ — null เมื่อยังไม่ได้กรอกต้นทุน
 * เก็บลงคอลัมน์ estimatedMargin เพื่อให้เรียงลำดับ "เมนูกำไรดี" ได้จากฐานข้อมูลตรง ๆ
 */
export function marginOf({ unitPrice, estimatedCost }) {
  const price = Number(unitPrice ?? 0);
  if (!price || estimatedCost == null) return null;
  return Number((((price - Number(estimatedCost)) / price) * 100).toFixed(2));
}

/** MENU-004 ถัดจากรหัสที่มีอยู่ — เลขเรียงอ่านง่ายกว่ารหัสสุ่มสำหรับของที่คนพูดถึงบ่อย */
export function nextMenuCode(existingCodes = []) {
  const used = existingCodes
    .map((c) => /^MENU-(\d+)$/.exec(String(c ?? ''))?.[1])
    .filter(Boolean)
    .map(Number);
  const next = used.length ? Math.max(...used) + 1 : 1;
  return `MENU-${String(next).padStart(3, '0')}`;
}

// ---------- จับคู่ชื่อรายการกับเมนู --------------------------------------------

/** ตัดช่องว่าง วรรณยุกต์ที่พิมพ์เกิน และเครื่องหมายทิ้ง เพื่อเทียบชื่อแบบหลวม ๆ */
export function normaliseName(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[\s\-_.()[\]"'“”·]/g, '')
    .trim();
}

/**
 * หาว่ารายการบนใบเสนอราคาตรงกับเมนูไหน
 *
 * ไล่จากเข้มไปหลวม: ตรงเป๊ะ → ชื่อเมนูอยู่ในชื่อรายการ → ชื่อรายการอยู่ในชื่อเมนู
 * ไม่ใช้การเดาแบบคะแนนความคล้าย เพราะจับผิดเมนูแล้วรายงานการตลาดจะเพี้ยนแบบเงียบ ๆ
 * ซึ่งแย่กว่าปล่อยให้ไม่ผูกเมนูแล้วให้คนมากดผูกเอง
 *
 * @param {Array<{id: number, name: string, menuCode?: string}>} menus
 * @param {string} itemName
 * @returns {object|null}
 */
export function matchMenuByName(menus = [], itemName) {
  const target = normaliseName(itemName);
  if (!target || target.length < 3) return null;

  const prepared = menus.map((m) => ({ menu: m, key: normaliseName(m.name) })).filter((m) => m.key);

  const exact = prepared.find((m) => m.key === target);
  if (exact) return exact.menu;

  // ชื่อเมนูโผล่อยู่ในชื่อรายการ เช่น "ปิ่นโตชุดเล็ก (3 อย่าง) จำนวน 20 ชุด"
  const contained = prepared
    .filter((m) => m.key.length >= 4 && target.includes(m.key))
    .sort((a, b) => b.key.length - a.key.length)[0];
  if (contained) return contained.menu;

  const reverse = prepared
    .filter((m) => target.length >= 4 && m.key.includes(target))
    .sort((a, b) => a.key.length - b.key.length)[0];
  return reverse?.menu ?? null;
}

// ---------- สรุปยอดขายรายเมนู --------------------------------------------------

const MS_DAY = 86_400_000;

/** คีย์ของช่วงเวลาที่แถวนี้ตกอยู่ — 'YYYY-MM-DD' | 'YYYY-Www' | 'YYYY-MM' */
export function periodKeyOf(date, period = 'day') {
  const d = new Date(date);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  if (period === 'month') return `${y}-${m}`;
  if (period === 'week') {
    // สัปดาห์เริ่มวันจันทร์ตามที่คนไทยใช้จัดตารางครัว
    const day = (d.getUTCDay() + 6) % 7;
    const monday = new Date(Date.UTC(y, d.getUTCMonth(), d.getUTCDate() - day));
    return `W${monday.toISOString().slice(0, 10)}`;
  }
  return `${y}-${m}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

/** ป้ายชื่อช่วงเวลาที่คนอ่านรู้เรื่อง (ปี พ.ศ.) */
export function periodLabel(key, period = 'day') {
  const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  if (period === 'month') {
    const [y, m] = key.split('-').map(Number);
    return `${TH_MONTHS[m - 1]} ${y + 543}`;
  }
  if (period === 'week') {
    const start = new Date(`${key.slice(1)}T00:00:00.000Z`);
    const end = new Date(start.getTime() + 6 * MS_DAY);
    return `${start.getUTCDate()} ${TH_MONTHS[start.getUTCMonth()]} – ${end.getUTCDate()} ${TH_MONTHS[end.getUTCMonth()]}`;
  }
  const [y, m, d] = key.split('-').map(Number);
  return `${d} ${TH_MONTHS[m - 1]} ${y + 543}`;
}

/**
 * รวมยอดขายรายเมนูจากแถว order item ดิบ
 *
 * รับแถวที่มี { menuId, menuName, categoryName, eventDate, quantity, lineTotal, orderId }
 * แล้วคืนทั้งยอดรวมรายเมนู และเส้นเวลาแยกตามช่วงที่เลือก — สองมุมนี้ตอบคนละคำถาม
 * ("เมนูไหนขายดี" กับ "ขายดีช่วงไหน") และ AI ต้องใช้ทั้งคู่เพื่อวิเคราะห์การตลาด
 *
 * @param {Array} rows
 * @param {{period?: string}} options
 */
export function summariseMenuSales(rows = [], { period = DEFAULT_PERIOD } = {}) {
  const byMenu = new Map();
  const byPeriod = new Map();
  let totalRevenue = 0;
  let totalQuantity = 0;
  const orderIds = new Set();
  let unlinkedRevenue = 0;
  let unlinkedLines = 0;

  for (const row of rows) {
    const revenue = Number(row.lineTotal ?? 0);
    const quantity = Number(row.quantity ?? 0);
    totalRevenue += revenue;
    totalQuantity += quantity;
    if (row.orderId != null) orderIds.add(row.orderId);

    if (row.menuId == null) {
      unlinkedRevenue += revenue;
      unlinkedLines += 1;
    }

    // รายการที่ยังไม่ผูกเมนู รวมไว้เป็นก้อนเดียวชื่อ "ยังไม่ผูกเมนู" ไม่ทิ้ง —
    // ถ้าตัดทิ้ง ผลรวมของรายงานจะไม่เท่ากับยอดขายจริงแล้วไม่มีใครเชื่อรายงานอีก
    const key = row.menuId == null ? 'unlinked' : `m${row.menuId}`;
    const bucket = byMenu.get(key) ?? {
      menuId: row.menuId ?? null,
      menuCode: row.menuCode ?? null,
      name: row.menuId == null ? 'ยังไม่ผูกเมนู' : (row.menuName ?? 'ไม่ทราบชื่อเมนู'),
      categoryName: row.categoryName ?? null,
      quantity: 0,
      revenue: 0,
      orders: new Set(),
      unitPrice: row.unitPrice == null ? null : Number(row.unitPrice),
      estimatedCost: row.estimatedCost == null ? null : Number(row.estimatedCost),
    };
    bucket.quantity += quantity;
    bucket.revenue += revenue;
    if (row.orderId != null) bucket.orders.add(row.orderId);
    byMenu.set(key, bucket);

    const pKey = periodKeyOf(row.eventDate, period);
    const slot = byPeriod.get(pKey) ?? { key: pKey, label: periodLabel(pKey, period), quantity: 0, revenue: 0, orders: new Set() };
    slot.quantity += quantity;
    slot.revenue += revenue;
    if (row.orderId != null) slot.orders.add(row.orderId);
    byPeriod.set(pKey, slot);
  }

  const menus = [...byMenu.values()]
    .map((m) => ({
      menuId: m.menuId,
      menuCode: m.menuCode,
      name: m.name,
      categoryName: m.categoryName,
      quantity: round2(m.quantity),
      revenue: round2(m.revenue),
      orders: m.orders.size,
      share: totalRevenue > 0 ? round2((m.revenue / totalRevenue) * 100) : 0,
      avgPrice: m.quantity > 0 ? round2(m.revenue / m.quantity) : null,
      // กำไรประเมินจากต้นทุนที่ตั้งไว้บนเมนู — ไม่ใช่ต้นทุนจริงหลังปิดงาน
      estimatedProfit: m.estimatedCost == null ? null : round2(m.revenue - m.estimatedCost * m.quantity),
    }))
    .sort((a, b) => b.revenue - a.revenue);

  const series = [...byPeriod.values()]
    .map((s) => ({ key: s.key, label: s.label, quantity: round2(s.quantity), revenue: round2(s.revenue), orders: s.orders.size }))
    .sort((a, b) => (a.key < b.key ? -1 : 1));

  return {
    period,
    totals: {
      revenue: round2(totalRevenue),
      quantity: round2(totalQuantity),
      orders: orderIds.size,
      menus: menus.filter((m) => m.menuId != null).length,
      avgPerOrder: orderIds.size > 0 ? round2(totalRevenue / orderIds.size) : 0,
    },
    // บอกตรง ๆ ว่ารายงานครอบคลุมแค่ไหน — ตัวเลขที่ไม่รู้ว่าขาดอะไรไปคือตัวเลขที่ใช้ตัดสินใจไม่ได้
    coverage: {
      unlinkedLines,
      unlinkedRevenue: round2(unlinkedRevenue),
      linkedPercent: totalRevenue > 0 ? round2(((totalRevenue - unlinkedRevenue) / totalRevenue) * 100) : 100,
    },
    menus,
    series,
  };
}

const round2 = (n) => Math.round(Number(n) * 100) / 100;

/**
 * แปลงผลสรุปเป็นข้อความสั้น ๆ สำหรับใส่ในบริบทของผู้ช่วย AI
 *
 * ตั้งใจให้สั้น — บริบทที่ยาวเกินไปทำให้โมเดลเสียโฟกัสและกินโควต้าโทเคน
 * เอาเฉพาะเมนูขายดี 8 อันดับ กับเส้นเวลา 8 ช่วงล่าสุดก็พอให้วิเคราะห์แนวโน้มได้
 */
export function formatMenuSalesForAi(summary, { top = 8, spans = 8 } = {}) {
  if (!summary || summary.totals.revenue <= 0) return null;

  const money = (n) => Number(n).toLocaleString('th-TH', { maximumFractionDigits: 0 });
  const lines = [
    `- ยอดขายรวม ${money(summary.totals.revenue)} บาท จาก ${summary.totals.orders} ออเดอร์ ` +
      `(เฉลี่ย ${money(summary.totals.avgPerOrder)} บาท/ออเดอร์)`,
    `- ผูกกับเมนูในทะเบียนแล้ว ${summary.coverage.linkedPercent}% ของยอดขาย` +
      (summary.coverage.unlinkedLines > 0
        ? ` (อีก ${summary.coverage.unlinkedLines} รายการยังไม่ผูกเมนู ${money(summary.coverage.unlinkedRevenue)} บาท)`
        : ''),
    '',
    'เมนูขายดี (เรียงตามยอดขาย):',
    ...summary.menus
      .slice(0, top)
      .map(
        (m, i) =>
          `${i + 1}. ${m.name} — ${money(m.revenue)} บาท · ${m.quantity} หน่วย · ${m.orders} ออเดอร์ · ` +
          `${m.share}% ของยอดขาย` +
          (m.estimatedProfit != null ? ` · กำไรประเมิน ${money(m.estimatedProfit)} บาท` : '')
      ),
    '',
    `ยอดขายราย${periodSpec(summary.period).label.replace('ราย', '')}:`,
    ...summary.series
      .slice(-spans)
      .map((s) => `- ${s.label}: ${money(s.revenue)} บาท · ${s.orders} ออเดอร์ · ${s.quantity} หน่วย`),
  ];

  return lines.join('\n');
}
