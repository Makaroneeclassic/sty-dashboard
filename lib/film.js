/**
 * ฟิล์มดอทคอม — ฝั่งเซิร์ฟเวอร์ (โหลดข้อมูล · เปิดใช้งาน · คิดราคาซ้ำก่อนบันทึก)
 *
 * ข้อมูลแยกตามบริษัท — ธุรกิจนี้เปิดในนาม ORBIT แต่โครงสร้างไม่ผูกกับบริษัทเดียว
 * บริษัทที่ "เปิดใช้ธุรกิจฟิล์ม" คือบริษัทที่มีแถว business_lines slug = 'film'
 */

import { prisma } from './db.js';
import {
  DEFAULT_OWN_TIERS,
  PROJECT_TYPES,
  ROLL_SQFT,
  SEED_BRANDS,
  SEED_PRODUCTS,
  calculateFilm,
  costPerSqftOf,
  filmSettingsOf,
} from './film-pricing.js';
import { pricingAgentRate } from './commission-tiers.js';

const text = (v, max) => String(v ?? '').trim().slice(0, max) || null;

export const FILM_SLUG = 'film';

/** บริษัทที่เปิดใช้ธุรกิจฟิล์มแล้ว */
export async function filmCompanies(where = {}) {
  const lines = await prisma.businessLine.findMany({
    where: { slug: FILM_SLUG, isActive: true, company: where },
    select: {
      company: {
        select: { id: true, code: true, name: true, commissionInternalPercent: true, commissionExternalPercent: true, commissionExternalClosedPercent: true, commissionInternalTiers: true },
      },
    },
    orderBy: { sortOrder: 'asc' },
  });
  return lines.map((l) => l.company);
}

/** ทุกอย่างที่หน้าเครื่องคำนวณต้องใช้ของบริษัทหนึ่ง */
export async function loadFilmData(companyId) {
  const [products, settingsRow, brands, packages] = await Promise.all([
    prisma.filmProduct.findMany({ where: { companyId }, orderBy: [{ sortOrder: 'asc' }, { costPerRoll: 'asc' }] }),
    prisma.filmSettings.findUnique({ where: { companyId } }),
    prisma.filmBrand.findMany({
      where: { companyId },
      include: { packages: { orderBy: { maxSqft: 'asc' } } },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    }),
    prisma.filmPackage.findMany({ where: { companyId }, orderBy: { maxSqft: 'asc' } }),
  ]);
  return { products, settings: filmSettingsOf(settingsRow?.values), brands, packages };
}

/**
 * เปิดใช้ธุรกิจฟิล์มให้บริษัท: แถว business_lines + ข้อมูลตั้งต้นจาก FilmCal
 *
 * รันซ้ำได้ ไม่ทับของที่แก้ไว้ — สร้างเฉพาะที่ยังไม่มี (รุ่นฟิล์ม/แบรนด์ตามชื่อ)
 * แพ็กเกจของเราสร้างเมื่อยังไม่มีเลยสักแพ็กเกจ ราคาตั้งต้น = ราคาแนะนำของระบบ
 */
export async function setupFilm(companyId) {
  return prisma.$transaction(async (tx) => {
    const maxOrder = await tx.businessLine.aggregate({ where: { companyId }, _max: { sortOrder: true } });
    await tx.businessLine.upsert({
      where: { companyId_slug: { companyId, slug: FILM_SLUG } },
      update: { isActive: true, showOnCalendar: true },
      create: {
        companyId,
        slug: FILM_SLUG,
        name: 'ฟิล์มดอทคอม (ติดฟิล์มกรองแสงอาคาร)',
        kind: 'service',
        integration: 'internal',
        adapter: 'film',
        icon: 'SunDim',
        colorHex: '#0e7490',
        showOnCalendar: true,
        showOnDashboard: true,
        sortOrder: (maxOrder._max.sortOrder ?? 0) + 1,
        config: { href: '/film' },
      },
    });

    await tx.filmSettings.upsert({ where: { companyId }, update: {}, create: { companyId, values: {} } });

    const existing = new Set((await tx.filmProduct.findMany({ where: { companyId }, select: { name: true } })).map((p) => p.name));
    let order = existing.size;
    for (const [name, costPerRoll, market] of SEED_PRODUCTS) {
      if (existing.has(name)) continue;
      await tx.filmProduct.create({
        data: {
          companyId,
          name,
          costPerRoll,
          rollSqft: ROLL_SQFT,
          marketPricePerSqft: market,
          marketNote: 'ค่าประมาณเริ่มต้น',
          sortOrder: order++,
        },
      });
    }

    const brandNames = new Set((await tx.filmBrand.findMany({ where: { companyId }, select: { name: true } })).map((b) => b.name));
    let brandOrder = brandNames.size;
    for (const [name, pkgs] of Object.entries(SEED_BRANDS)) {
      if (brandNames.has(name)) continue;
      await tx.filmBrand.create({
        data: {
          companyId,
          name,
          sortOrder: brandOrder++,
          packages: { create: pkgs.map(([pkg, price, maxSqft]) => ({ name: pkg, price, maxSqft })) },
        },
      });
    }

    if ((await tx.filmPackage.count({ where: { companyId } })) === 0) {
      const settings = filmSettingsOf((await tx.filmSettings.findUnique({ where: { companyId } }))?.values);
      const products = await tx.filmProduct.findMany({ where: { companyId }, orderBy: { costPerRoll: 'asc' } });
      // รุ่นที่สองจากถูกสุด (Nano Ceramic) — FilmCal ใช้รุ่นนี้เป็นค่าตั้งต้นของแพ็กเกจ
      const product = products[1] ?? products[0];
      if (product) {
        for (const [name, maxSqft] of DEFAULT_OWN_TIERS) {
          const r = calculateFilm(
            { sqft: maxSqft, costPerSqft: costPerSqftOf(product), transport: settings.transportCost },
            settings
          );
          await tx.filmPackage.create({ data: { companyId, name, maxSqft, productId: product.id, price: r.suggested } });
        }
      }
    }
  });
}

/**
 * คิดราคาซ้ำที่เซิร์ฟเวอร์จากค่าที่หน้าจอส่งมา
 * @returns {Promise<{error?: string, product?, settings?, agent?, result?, inputs?}>}
 */
export async function priceFilmJob(companyId, body) {
  const product = body?.productId
    ? await prisma.filmProduct.findFirst({ where: { id: String(body.productId), companyId } })
    : null;
  if (!product) return { error: 'กรุณาเลือกรุ่นฟิล์ม' };
  const sqft = Number(body?.sqft);
  if (!(sqft > 0)) return { error: 'กรุณากรอกพื้นที่ติดตั้ง' };
  if (sqft > 100000) return { error: 'พื้นที่มากเกินไป กรุณาตรวจตัวเลข' };

  const settings = filmSettingsOf((await prisma.filmSettings.findUnique({ where: { companyId } }))?.values);
  const agent = body?.salesAgentId
    ? await prisma.salesAgent.findFirst({
        where: { id: String(body.salesAgentId), isActive: true },
        include: { company: { select: { commissionInternalPercent: true, commissionExternalPercent: true, commissionExternalClosedPercent: true, commissionInternalTiers: true } } },
      })
    : null;

  const inputs = {
    sqft,
    removalSqft: Math.max(0, Number(body?.removalSqft) || 0),
    scaffoldSqft: Math.max(0, Number(body?.scaffoldSqft) || 0),
    transport: body?.transport === '' || body?.transport == null ? settings.transportCost : Math.max(0, Number(body.transport) || 0),
    offeredPrice: Number(body?.offeredPrice) > 0 ? Number(body.offeredPrice) : null,
  };
  const result = calculateFilm(
    {
      ...inputs,
      costPerSqft: costPerSqftOf(product),
      marketAvgSqft: product.marketPricePerSqft == null ? null : Number(product.marketPricePerSqft),
      // เซลขั้นบันไดยังไม่รู้ว่างานนี้เป็นงานที่เท่าไรของเดือน — ตั้งราคาเผื่อขั้นสูงสุด
      commissionPct: agent ? pricingAgentRate(agent, agent.company) : 0,
    },
    settings
  );
  return { product, settings, agent, result, inputs };
}

/**
 * บริษัทที่ผู้ใช้คนนี้จัดการธุรกิจฟิล์มได้ — ต้องเปิดใช้แล้ว และอยู่ในขอบเขตสิทธิ์
 * คืน null = ใช้ไม่ได้
 */
export async function filmCompanyFor(session, companyId, permission, ownsCompany) {
  if (!companyId) return null;
  if (!ownsCompany(session, companyId, permission)) return null;
  const line = await prisma.businessLine.findUnique({
    where: { companyId_slug: { companyId, slug: FILM_SLUG } },
    select: { isActive: true },
  });
  return line?.isActive ? companyId : null;
}

// ---------------------------------------------------------------------------
// งานติดตั้ง
// ---------------------------------------------------------------------------

/** เลขที่ใบงาน FJ-<ปี พ.ศ.>-0001 — ออกในทรานแซกชันเดียวกับที่สร้างงาน */
export async function nextFilmJobNumber(tx, companyId, date = new Date()) {
  const year = new Date(date.getTime() + 7 * 3600_000).getUTCFullYear() + 543;
  const prefix = `FJ-${year}-`;
  const last = await tx.filmJob.findFirst({
    where: { companyId, jobNumber: { startsWith: prefix } },
    orderBy: { jobNumber: 'desc' },
    select: { jobNumber: true },
  });
  const n = last ? Number(last.jobNumber.slice(prefix.length)) + 1 : 1;
  return `${prefix}${String(n).padStart(4, '0')}`;
}

/** "YYYY-MM-DDTHH:mm" (เวลาไทยจากช่อง datetime-local) → Date · ค่าผิดรูปแบบ = null */
export function parseThaiDateTime(value) {
  const s = String(value ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(s)) return null;
  const d = new Date(`${s.length === 10 ? `${s}T09:00` : s}:00+07:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** ตรวจรายการฟิล์มที่ติด คืน { films, totalSqft } หรือสตริงข้อความผิดพลาด */
export async function normaliseJobFilms(companyId, input) {
  if (!Array.isArray(input) || input.length === 0) return 'กรุณาระบุฟิล์มที่ติดตั้งอย่างน้อย 1 รายการ';
  if (input.length > 30) return 'ระบุรายการฟิล์มได้ไม่เกิน 30 รายการ';
  const ids = input.map((f) => f?.productId).filter(Boolean).map(String);
  const products = ids.length
    ? await prisma.filmProduct.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, name: true } })
    : [];
  const byId = new Map(products.map((p) => [p.id, p]));

  const films = [];
  for (const raw of input) {
    const product = raw?.productId ? byId.get(String(raw.productId)) : null;
    const productName = String(product?.name ?? raw?.productName ?? '').trim().slice(0, 100);
    if (!productName) return 'กรุณาเลือกรุ่นฟิล์มให้ครบทุกรายการ';
    const sqft = Number(raw?.sqft);
    if (!Number.isFinite(sqft) || sqft < 0 || sqft > 100000) return `พื้นที่ของ ${productName} ไม่ถูกต้อง`;
    films.push({
      productId: product?.id ?? null,
      productName,
      sqft: Math.round(sqft * 100) / 100,
      location: String(raw?.location ?? '').trim().slice(0, 150),
    });
  }
  const totalSqft = Math.round(films.reduce((s, f) => s + f.sqft, 0) * 100) / 100;
  return { films, totalSqft };
}

/** ตรวจช่องของใบงาน (ใช้ทั้งเปิดใหม่และแก้ไข) — สตริง = ข้อความผิดพลาด */
export async function filmJobFields(companyId, body) {
  const customerName = text(body.customerName, 255);
  if (!customerName) return 'กรุณากรอกชื่อลูกค้า';
  const scheduledAt = parseThaiDateTime(body.scheduledAt);
  if (!scheduledAt) return 'กรุณาระบุวันนัดติดตั้ง';
  const scheduledEndAt = body.scheduledEndAt ? parseThaiDateTime(body.scheduledEndAt) : null;
  if (body.scheduledEndAt && !scheduledEndAt) return 'วันที่คาดว่าเสร็จไม่ถูกต้อง';
  if (scheduledEndAt && scheduledEndAt < scheduledAt) return 'วันที่คาดว่าเสร็จต้องไม่ก่อนวันนัดติดตั้ง';

  const films = await normaliseJobFilms(companyId, body.films);
  if (typeof films === 'string') return films;

  const warrantyYears = body.warrantyYears === '' || body.warrantyYears == null ? 5 : Number(body.warrantyYears);
  if (!Number.isInteger(warrantyYears) || warrantyYears < 0 || warrantyYears > 30) return 'ระยะรับประกันต้องเป็นจำนวนปี 0–30';
  const teamSize = body.teamSize === '' || body.teamSize == null ? null : Number(body.teamSize);
  if (teamSize != null && (!Number.isInteger(teamSize) || teamSize < 1 || teamSize > 50)) return 'จำนวนช่างไม่ถูกต้อง';

  return {
    customerName,
    customerPhone: text(body.customerPhone, 50),
    contactPerson: text(body.contactPerson, 150),
    customerEmail: text(body.customerEmail, 255),
    customerAddress: text(body.customerAddress, 2000),
    siteName: text(body.siteName, 200),
    installAddress: text(body.installAddress, 2000),
    mapUrl: text(body.mapUrl, 500),
    projectType: PROJECT_TYPES[body.projectType] ? body.projectType : 'other',
    films: films.films,
    totalSqft: films.totalSqft,
    removalOldFilm: Boolean(body.removalOldFilm),
    needsScaffold: Boolean(body.needsScaffold),
    scheduledAt,
    scheduledEndAt,
    installerName: text(body.installerName, 150),
    installerPhone: text(body.installerPhone, 50),
    teamSize,
    warrantyYears,
    note: text(body.note, 5000),
  };
}
