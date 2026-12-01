/**
 * วัดหน้าแรก — เวลาโหลดจริง และจำนวน query ของแต่ละส่วน
 *   node scripts/profile-home.mjs
 *
 * ใช้ตอนจะแก้เรื่องความเร็ว เพื่อไม่ให้เดาว่าอะไรช้า — วัดก่อน แก้ทีหลัง
 * เปิดนับ query ด้วย DATABASE_LOG_QUERIES ที่ lib/db.js มีอยู่แล้ว
 */

process.env.DATABASE_LOG_QUERIES = '1';
await import('dotenv/config');
process.env.DATABASE_LOG_QUERIES = '1';

const root = process.cwd().replace(/\\/g, '/');
const { prisma } = await import(`file:///${root}/lib/db.js`);
const { businessFinancials, currentMonthRange } = await import(`file:///${root}/lib/business/summary.js`);
const { fetchAllKpi } = await import(`file:///${root}/lib/business/registry.js`);
const { loginAsTestOwner } = await import(`file:///${root}/scripts/test-login.mjs`);

const BASE = process.env.BASE ?? 'http://localhost:3010';
const real = console.log;
let log = [];
console.log = (...a) => {
  const s = String(a[0] ?? '');
  if (s.startsWith('[q] ')) log.push(s.slice(4));
  else real(...a);
};

const range = currentMonthRange(new Date());

async function measure(label, fn) {
  log = [];
  const t = Date.now();
  try { await fn(); } catch (e) { real(`  (ล้ม: ${e.message})`); }
  const ms = Date.now() - t;
  const by = {};
  for (const q of log) {
    const k = q.replace(/ \d+ms$/, '');
    by[k] = (by[k] ?? 0) + 1;
  }
  real(`\n${label}: ${log.length} query · ${ms}ms`);
  for (const [k, n] of Object.entries(by).sort((a, b) => b[1] - a[1])) real(`   ${n}x ${k}`);
  return log.length;
}

real('=== หน้าแรก ===');
// รอบทิ้ง — ต้นทุนการเปิด pool ครั้งแรกไม่ใช่สิ่งที่อยากวัด
await fetchAllKpi({ companyIds: undefined }).catch(() => {});

const a = await measure('fetchAllKpi', () => fetchAllKpi({ companyIds: undefined }));
const b = await measure('businessFinancials', () => businessFinancials({ companyIds: undefined, ...range }));

/**
 * วัดได้แค่สองตัวนี้ตรง ๆ — ส่วนที่เหลือของหน้าแรก (digest · การ์ด · ปฏิทิน)
 * import ด้วย node ล้วนไม่ได้ เพราะไฟล์ใน lib/ ส่วนใหญ่ import กันแบบไม่ใส่นามสกุล
 * ซึ่ง bundler ของ Next รับได้แต่ node ESM ไม่รับ — จึงดูภาพรวมจากเวลาโหลดหน้าจริงแทน
 */
real(`\nรวมสองส่วนนี้: ${a + b} query`);

// ---- เวลาโหลดหน้าจริง ----
console.log = real;
const session = await loginAsTestOwner(BASE, { prefix: 'perf' });
try {
  const times = [];
  for (let i = 0; i < 6; i++) {
    const t = Date.now();
    const res = await fetch(`${BASE}/`, { headers: { cookie: session.cookie } });
    await res.text();
    times.push(Date.now() - t);
  }
  // รอบแรกรวมการคอมไพล์ของ dev server — ตัดทิ้ง แล้วดูค่ากลางของที่เหลือ
  const warm = times.slice(1).sort((x, y) => x - y);
  real(`\nเวลาโหลดหน้าแรกจริง: ${times.map((t) => `${t}ms`).join(' · ')}`);
  real(`   รอบแรก ${times[0]}ms (รวมคอมไพล์) · ค่ากลางหลังอุ่นเครื่อง ${warm[Math.floor(warm.length / 2)]}ms`);
} finally {
  await session.cleanup();
  await prisma.$disconnect();
}
