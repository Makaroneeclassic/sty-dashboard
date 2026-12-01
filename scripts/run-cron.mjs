/**
 * งานประจำวันทั้งหมดในที่เดียว — ให้ PM2 เรียกตามเวลา (ดู ecosystem.config.cjs)
 *   node scripts/run-cron.mjs
 *
 * ยิงเข้าปลายทาง /api/cron/* ของตัวเอง แทนที่จะ import ตรรกะมารันตรง ๆ ด้วยสองเหตุผล:
 *   1. ตรรกะเดียวกับที่ทดสอบไว้ และเรียกจากที่อื่นได้ด้วย (เช่น cron ของโฮสต์)
 *   2. ไม่ต้องเปิดการเชื่อมต่อฐานข้อมูลชุดที่สองจากโพรเซสแยก
 *
 * **ยิงเข้า 127.0.0.1 เสมอ ไม่ใช่โดเมนสาธารณะ** — งานนี้รันอยู่บนเครื่องเดียวกับแอป
 * การวิ่งออกไปที่ APP_URL แล้วอ้อมกลับเข้ามาทาง nginx/Cloudflare เพิ่มจุดที่พังได้
 * โดยไม่ได้อะไรเลย (DNS · TLS · WAF ที่บล็อก POST ที่ไม่มี header ของเบราว์เซอร์ ·
 * และ 502 ทุกครั้งที่ตัวแอปกำลังรีสตาร์ท) ถ้าจำเป็นต้องยิงข้ามเครื่องจริง ๆ
 * ตั้ง CRON_BASE_URL ทับได้
 *
 * รอแอปตื่นก่อนด้วย — `pm2 restart all` จะรีสตาร์ททั้ง office และ office-cron
 * พร้อมกัน สคริปต์นี้จึงมักได้คิวรันตอนที่เซิร์ฟเวอร์ยังบูตไม่เสร็จ ซึ่งเป็นที่มา
 * ของ 502 ที่เจอบ่อยที่สุด การลองใหม่สองสามครั้งแก้ปัญหานี้ได้ทั้งหมด
 *
 * งานที่ล้มไม่หยุดงานถัดไป — สรุปประจำวันพังไม่ควรทำให้การเตือนโน้ตปฏิทินไม่ถูกส่ง
 * และ exit code เป็น 1 เมื่อมีงานใดล้ม เพื่อให้เห็นใน `pm2 logs` ว่ารอบนั้นไม่สมบูรณ์
 */

import 'dotenv/config';

const PORT = process.env.PORT || '3010';
const BASE = (process.env.CRON_BASE_URL || `http://127.0.0.1:${PORT}`).replace(/\/$/, '');
const SECRET = process.env.CRON_SECRET;

/** สถานะที่แปลว่า "ลองใหม่แล้วน่าจะได้" — ฝั่งตรงข้ามยังไม่พร้อม ไม่ใช่คำขอผิด */
const RETRYABLE = [502, 503, 504];
const ATTEMPTS = 5;
const WAIT_MS = 6_000;

const JOBS = [
  { name: 'สรุปสิ่งที่ต้องตามประจำวัน', path: '/api/cron/daily-digest' },
  { name: 'เตือนโน้ตในปฏิทิน', path: '/api/cron/calendar-reminders' },
];

if (!SECRET) {
  console.error('[cron] ยังไม่ได้ตั้ง CRON_SECRET ในไฟล์ .env — ข้ามการรันทั้งหมด');
  process.exit(1);
}

const stamp = () => new Date().toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** รอจนพอร์ตของแอปตอบ ก่อนเริ่มยิงงานจริง */
async function waitForApp() {
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    try {
      // ยิงที่ปลายทางเดียวกับงานจริงแต่ไม่ใส่ความลับ — ตอบ 401 ก็ถือว่าแอปตื่นแล้ว
      const res = await fetch(`${BASE}/api/cron/daily-digest`, {
        method: 'POST',
        signal: AbortSignal.timeout(10_000),
      });
      if (!RETRYABLE.includes(res.status)) return true;
    } catch {
      /* ยังต่อไม่ได้ */
    }
    if (attempt < ATTEMPTS) {
      console.log(`[cron] ${stamp()} · แอปยังไม่ตอบที่ ${BASE} — รออีก ${WAIT_MS / 1000} วิ (ครั้งที่ ${attempt}/${ATTEMPTS})`);
      await sleep(WAIT_MS);
    }
  }
  return false;
}

/** อ่านคำตอบให้ได้ข้อความเสมอ — หน้า error ของ nginx เป็น HTML ไม่ใช่ JSON */
async function describe(res) {
  const text = await res.text().catch(() => '');
  try {
    const json = JSON.parse(text);
    return json?.error ?? JSON.stringify(json).slice(0, 300);
  } catch {
    const server = res.headers.get('server');
    const plain = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
    return [plain || '(ไม่มีเนื้อหา)', server ? `ตอบจาก ${server}` : null].filter(Boolean).join(' · ');
  }
}

let failed = 0;

if (!(await waitForApp())) {
  console.error(
    `[cron] ${stamp()} · ติดต่อแอปที่ ${BASE} ไม่ได้เลยหลังลอง ${ATTEMPTS} ครั้ง — ` +
      'ตรวจว่า pm2 app "office" ทำงานอยู่ (pm2 status) และฟังพอร์ตเดียวกับ PORT ใน .env'
  );
  process.exitCode = 1;
} else {
  for (const job of JOBS) {
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      try {
        const res = await fetch(`${BASE}${job.path}`, {
          method: 'POST',
          headers: { authorization: `Bearer ${SECRET}` },
          // งานสรุปอ่านข้อมูลหลายโมดูล ให้เวลาพอสมควรก่อนถือว่าไม่ตอบ
          signal: AbortSignal.timeout(120_000),
        });

        if (res.ok) {
          const body = await res.text();
          console.log(`[cron] ${stamp()} · ${job.name} สำเร็จ`, body.slice(0, 300));
          break;
        }

        const detail = await describe(res);
        if (RETRYABLE.includes(res.status) && attempt < ATTEMPTS) {
          console.log(
            `[cron] ${stamp()} · ${job.name} ได้ HTTP ${res.status} — ลองใหม่ใน ${WAIT_MS / 1000} วิ (ครั้งที่ ${attempt}/${ATTEMPTS})`
          );
          await sleep(WAIT_MS);
          continue;
        }

        failed += 1;
        console.error(`[cron] ${stamp()} · ${job.name} ล้มเหลว (HTTP ${res.status}) — ${detail}`);
        break;
      } catch (err) {
        if (attempt < ATTEMPTS) {
          console.log(
            `[cron] ${stamp()} · ${job.name} ติดต่อไม่ได้ (${err?.message ?? err}) — ลองใหม่ใน ${WAIT_MS / 1000} วิ`
          );
          await sleep(WAIT_MS);
          continue;
        }
        failed += 1;
        console.error(`[cron] ${stamp()} · ${job.name} ล้มเหลว:`, err?.message ?? err);
        break;
      }
    }
  }

  // ตั้ง exit code แล้วปล่อยให้ Node ปิดตัวเองเมื่องานที่ค้างหมด — เรียก process.exit()
  // ทันทีขณะที่ตัวจับเวลาของ AbortSignal ยังไม่ถูกเก็บ ทำให้ Node บนวินโดวส์ crash
  // ด้วย assertion ของ libuv (ผลลัพธ์ถูกต้องแล้วแต่ exit code เพี้ยน)
  process.exitCode = failed === 0 ? 0 : 1;
}
