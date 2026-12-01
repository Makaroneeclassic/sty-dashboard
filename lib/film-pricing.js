/**
 * ฟิล์มดอทคอม — เครื่องคำนวณต้นทุน / ราคา / พื้นที่ต่อรอง / เทียบตลาด
 *
 * ย้ายมาจาก FilmCal (lib/pricing.ts) สูตรเดิมทุกบรรทัด ใช้ได้ทั้งเบราว์เซอร์และ
 * เซิร์ฟเวอร์ — หน้าจอคิดสดตอนพิมพ์ ส่วน API คิดซ้ำก่อนบันทึก ไม่เชื่อตัวเลขจากหน้าจอ
 *
 * ไฟล์นี้ห้าม import prisma (ถูกใช้ในคอมโพเนนต์ฝั่งเบราว์เซอร์)
 */

/** 1 ม้วน 1.52 × 30 ม. */
export const ROLL_SQFT = 490.83;

/** ตัวแปรต้นทุนและการตั้งราคา — [คีย์, ป้าย, ค่าตั้งต้น] ลำดับตามหน้าตั้งค่า */
export const FILM_SETTING_FIELDS = [
  ['wastagePercent', 'เผื่อเศษฟิล์ม (%)', 15],
  ['laborBasePrice', 'ค่าแรงเหมาขั้นต่ำ (฿)', 1600],
  ['laborBaseSqft', 'ค่าแรงเหมาครอบคลุมถึง (ตร.ฟ.)', 100],
  ['laborExtraRate', 'ค่าแรงส่วนที่เกิน (฿/ตร.ฟ.)', 15],
  ['removalRate', 'ลอกฟิล์มเก่า (฿/ตร.ฟ.)', 5],
  ['scaffoldRate', 'นั่งร้าน/ที่สูง (฿/ตร.ฟ.)', 5],
  ['transportCost', 'ค่าเดินทางเริ่มต้น (฿/งาน)', 500],
  ['consumablesCost', 'อุปกรณ์สิ้นเปลือง (฿/งาน)', 200],
  ['overheadPercent', 'การตลาด/ส่วนกลาง (%)', 10],
  ['cacPerJob', 'ค่าหาลูกค้า (CAC) ต่องาน (฿)', 0],
  ['warrantyRiskPercent', 'ความเสี่ยงรับประกัน (%)', 3],
  ['minimumCharge', 'ราคาขั้นต่ำต่องาน (฿)', 5000],
  ['targetMarginPercent', 'Margin เป้าหมาย (%)', 35],
  ['minMarginPercent', 'Margin ขั้นต่ำ (%)', 20],
  ['smallJobSqft', 'งานเล็กเมื่อพื้นที่ < (ตร.ฟ.)', 160],
  ['largeJobSqft', 'งานใหญ่เมื่อพื้นที่ > (ตร.ฟ.)', 540],
];

export const DEFAULT_FILM_SETTINGS = Object.fromEntries(FILM_SETTING_FIELDS.map(([k, , v]) => [k, v]));

/** รวมค่าที่บันทึกไว้กับค่าตั้งต้น — คีย์ที่หาย/ผิดรูปแบบใช้ค่าตั้งต้น */
export function filmSettingsOf(values) {
  const out = { ...DEFAULT_FILM_SETTINGS };
  for (const [k] of FILM_SETTING_FIELDS) {
    const n = Number(values?.[k]);
    if (values?.[k] !== undefined && values?.[k] !== null && values?.[k] !== '' && Number.isFinite(n) && n >= 0) out[k] = n;
  }
  return out;
}

export const PROJECT_TYPES = {
  condo: 'คอนโด',
  house: 'บ้าน',
  office: 'ออฟฟิศ / อาคาร',
  other: 'อื่น ๆ',
};

export const TIER_LABEL = {
  small: { text: 'งานเล็ก / คอนโด', tone: 'badge-warn' },
  medium: { text: 'งานขนาดกลาง', tone: 'badge-info' },
  large: { text: 'งานใหญ่ (Economy of Scale)', tone: 'badge-ok' },
};

const r2 = (n) => Math.round(n * 100) / 100;
const ceil100 = (n) => Math.ceil(n / 100) * 100;

export function costPerSqftOf(product) {
  const roll = Number(product?.rollSqft ?? ROLL_SQFT) || ROLL_SQFT;
  return Number(product?.costPerRoll ?? 0) / roll;
}

/**
 * @param {{sqft:number, costPerSqft:number, removalSqft?:number, scaffoldSqft?:number, transport?:number,
 *   marketAvgSqft?:number|null, offeredPrice?:number|null, commissionPct?:number}} i
 * @param {object} s ผลจาก filmSettingsOf()
 */
export function calculateFilm(i, s) {
  const sqft = Math.max(0, Number(i.sqft) || 0);

  // A. ต้นทุนทางตรง
  const material = sqft * (Number(i.costPerSqft) || 0);
  // ค่าแรง: เหมาขั้นต่ำถึง laborBaseSqft แล้วคิดเพิ่มต่อ ตร.ฟ. ส่วนที่เกิน + ลอกฟิล์ม + นั่งร้าน
  const laborBase = sqft > 0 ? s.laborBasePrice : 0;
  const laborExtra = Math.max(0, sqft - s.laborBaseSqft) * s.laborExtraRate;
  const removal = Math.max(0, Number(i.removalSqft) || 0) * s.removalRate;
  const scaffold = Math.max(0, Number(i.scaffoldSqft) || 0) * s.scaffoldRate;
  const labor = laborBase + laborExtra + removal + scaffold;
  const direct = material + labor;

  // B. ต้นทุนแฝง
  const wastage = material * (s.wastagePercent / 100);
  const transport = Math.max(0, Number(i.transport) || 0);
  const consumables = s.consumablesCost;
  const beforeOverhead = direct + wastage + transport + consumables;
  const overhead = beforeOverhead * (s.overheadPercent / 100) + s.cacPerJob;
  const warranty = (beforeOverhead + overhead) * (s.warrantyRiskPercent / 100);
  const netCost = beforeOverhead + overhead + warranty;
  const hidden = wastage + transport + consumables + overhead + warranty;

  // ราคาตามเป้า margin (margin คิดจากราคาขาย หลังหักค่าคอมเซล)
  const comm = (Number(i.commissionPct) || 0) / 100;
  const priceFor = (marginPct) => ceil100(netCost / Math.max(0.01, 1 - marginPct / 100 - comm));
  const targetPrice = priceFor(s.targetMarginPercent);
  const floorPrice = priceFor(s.minMarginPercent);

  const tier = sqft < s.smallJobSqft ? 'small' : sqft > s.largeJobSqft ? 'large' : 'medium';

  let suggested = targetPrice;
  let minimumApplied = false;
  if (tier === 'small' && targetPrice < s.minimumCharge) {
    suggested = s.minimumCharge;
    minimumApplied = true;
  }

  // งานใหญ่: แนะนำส่วนลดตามปริมาณ ลงไปได้ถึงราคาที่ยังได้ margin ขั้นต่ำ
  const volumeDiscount =
    tier === 'large' && suggested > floorPrice
      ? { price: floorPrice, amount: suggested - floorPrice, pct: ((suggested - floorPrice) / suggested) * 100 }
      : null;

  const offered = Number(i.offeredPrice) > 0 ? Number(i.offeredPrice) : suggested;
  const commission = offered * comm;
  const profit = offered - netCost - commission;
  const marginPct = offered > 0 ? (profit / offered) * 100 : 0;

  // พื้นที่ต่อรอง (ราคาคุ้มทุนรวมค่าคอมแล้ว)
  const breakEven = netCost / Math.max(0.01, 1 - comm);
  const maxDiscountToBreakEven = offered > 0 ? Math.max(0, ((offered - breakEven) / offered) * 100) : 0;
  const maxDiscountToFloor = offered > 0 ? Math.max(0, ((offered - floorPrice) / offered) * 100) : 0;

  const marketAvg = Number(i.marketAvgSqft) || 0;
  const market =
    marketAvg > 0 && sqft > 0
      ? {
          avgSqft: marketAvg,
          total: marketAvg * sqft,
          offeredSqft: offered / sqft,
          diffPct: ((offered / sqft - marketAvg) / marketAvg) * 100,
        }
      : null;

  return {
    tier,
    breakdown: {
      material: r2(material),
      labor: r2(labor),
      laborBase: r2(laborBase),
      laborExtra: r2(laborExtra),
      removal: r2(removal),
      scaffold: r2(scaffold),
      direct: r2(direct),
      wastage: r2(wastage),
      transport: r2(transport),
      consumables: r2(consumables),
      overhead: r2(overhead),
      warranty: r2(warranty),
      hidden: r2(hidden),
      netCost: r2(netCost),
    },
    perSqft: sqft > 0 ? { netCost: netCost / sqft, hidden: hidden / sqft } : null,
    targetPrice,
    floorPrice,
    suggested,
    minimumApplied,
    volumeDiscount,
    offered,
    profit: r2(profit),
    marginPct,
    commissionPct: comm * 100,
    commission: r2(commission),
    breakEven: r2(breakEven),
    maxDiscountToBreakEven,
    maxDiscountToFloor,
    market,
  };
}

/**
 * แพ็กเกจของคู่แข่งที่ลูกค้าต้องซื้อสำหรับพื้นที่นี้ (แพ็กเกจเล็กสุดที่ครอบคลุม)
 * พื้นที่เกินแพ็กเกจใหญ่สุด → ประมาณจากเรท ฿/ตร.ฟ. ของแพ็กเกจใหญ่สุด
 */
export function matchPackage(packages, sqft) {
  const sorted = [...(packages ?? [])].sort((a, b) => Number(a.maxSqft) - Number(b.maxSqft));
  if (!sorted.length || sqft <= 0) return null;
  const pkg = sorted.find((p) => Number(p.maxSqft) >= sqft);
  if (pkg) return { pkg, price: Number(pkg.price), estimated: false };
  const top = sorted[sorted.length - 1];
  return { pkg: top, price: Math.round((Number(top.price) / Number(top.maxSqft)) * sqft), estimated: true };
}

// ---------------------------------------------------------------------------
// ข้อมูลตั้งต้น (จาก FilmCal scripts/init-db.js) — ค่าประมาณ แก้ได้ในหน้าตั้งค่า
// ---------------------------------------------------------------------------

/** [รุ่น, ต้นทุน/ม้วน, ราคาตลาดเฉลี่ย ฿/ตร.ฟ.] */
export const SEED_PRODUCTS = [
  ['Ceramic Film', 5500, 60],
  ['Nano Ceramic Film', 6800, 79],
  ['Sputtering Film', 7800, 88],
  ['Premium Nano Ceramic Film', 8000, 98],
  ['Ceramic+Titanium', 8400, 102],
  ['UHD Ceramic', 12400, 139],
  ['Nano Sputtering Film', 12900, 149],
  ['Nano Quantum I8', 19200, 214],
  ['Crystal Montage', 36000, 353],
];

/** แพ็กเกจราคาเหมาของคู่แข่ง: [ชื่อแพ็กเกจ, ราคา, พื้นที่สูงสุด ตร.ฟ.] */
export const SEED_BRANDS = {
  'SUNNEXT Advance Thermal Shield': [
    ['คอนโด', 5000, 100],
    ['ทาวน์โฮม', 10000, 200],
    ['บ้านแฝด', 17500, 350],
    ['บ้านเดี่ยว', 25000, 500],
  ],
  'HeatGard window film': [
    ['คอนโดเล็ก', 4500, 70],
    ['คอนโดใหญ่', 8500, 150],
    ['ทาวน์โฮม', 9900, 180],
    ['บ้านเดี่ยว Size S', 12900, 240],
    ['บ้านเดี่ยว Size M', 16900, 330],
    ['บ้านเดี่ยว Size L', 21900, 450],
  ],
  'ST HATA GRow': [
    ['คอนโด', 4300, 85],
    ['ทาวน์โฮม', 9800, 200],
    ['บ้านแฝด', 14400, 300],
    ['บ้านเดี่ยว', 17900, 380],
  ],
};

/** ขนาดแพ็กเกจมาตรฐานของเรา (ราคาตั้งต้น = ราคาแนะนำของระบบ) */
export const DEFAULT_OWN_TIERS = [
  ['คอนโด', 100],
  ['ทาวน์โฮม', 200],
  ['บ้านแฝด', 350],
  ['บ้านเดี่ยว', 500],
];

export const OWN_BRAND = 'ฟิล์มดอทคอม';
