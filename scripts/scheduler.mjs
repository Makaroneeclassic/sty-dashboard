/**
 * ตัวจัดเวลางานประจำของระบบ — โพรเซสที่รันค้างตลอด (pm2 app "office-cron")
 *   node scripts/scheduler.mjs
 *
 * แทนแบบเดิมที่ให้ PM2 ปลุกสคริปต์ตาม cron_restart แล้วจบ (autorestart: false) — แบบนั้น PM2
 * แสดงสถานะ "stopped" หลังรันทุกรอบ และหลัง reboot / pm2 restart / resurrect บางกรณี cron_restart
 * ไม่ปลุกกลับมาอีกเลย งานประจำวันจึงหายเงียบ ๆ แบบนี้สถานะเป็น online ตลอด ล้มเมื่อไร PM2 รีสตาร์ตให้
 *
 * เวลาคิดตามเวลาไทยเสมอ (ไม่ขึ้นกับ timezone ของเครื่อง)
 * จำว่ารอบไหนรันไปแล้วในไฟล์ logs/scheduler-state.json — รีสตาร์ตกี่ครั้งก็ไม่รันงานรายวันซ้ำ
 * และถ้าโพรเซสล่มตรงเวลางาน กลับมาภายใน CATCH_UP_MIN นาทีจะรันรอบที่พลาดให้
 *
 * ยิงเข้า /api/cron/* ของแอปที่ 127.0.0.1 (เหตุผลเดียวกับ scripts/run-cron.mjs)
 */

import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';

const PORT = process.env.PORT || '3010';
const BASE = (process.env.CRON_BASE_URL || `http://127.0.0.1:${PORT}`).replace(/\/$/, '');
const SECRET = process.env.CRON_SECRET;
const STATE_FILE = path.resolve('logs', 'scheduler-state.json');
const TICK_MS = 20_000;
const CATCH_UP_MIN = 180;

/**
 * งานรายวัน: at = 'HH:MM' เวลาไทย · งานทุกนาที: every = จำนวนนาที
 * งานคิว AI คอนเทนต์ทำทีละงาน ยิงทุกนาที — ถ้าคิวว่างตอบกลับทันที ไม่เสียอะไร
 */
const JOBS = [
  { key: 'daily-digest', name: 'สรุปสิ่งที่ต้องตามประจำวัน', path: '/api/cron/daily-digest', at: '08:30', timeoutMs: 120_000 },
  { key: 'calendar-reminders', name: 'เตือนโน้ตในปฏิทิน', path: '/api/cron/calendar-reminders', at: '08:30', timeoutMs: 120_000 },
  { key: 'tiktok-content', name: 'AI คอนเทนต์ TikTok เข้าคิวรอบ 10:00', path: '/api/cron/tiktok-content', at: '10:00', timeoutMs: 60_000 },
  { key: 'content-queue', name: 'ทำงานในคิว AI คอนเทนต์', path: '/api/cron/content-queue', every: 1, timeoutMs: 300_000, quiet: true },
];


/** เวลาไทยตอนนี้ → { date: 'YYYY-MM-DD', minutes: นาทีนับจากเที่ยงคืน } */
function bangkokNow() {
  const b = new Date(Date.now() + 7 * 3600_000);
  return { date: b.toISOString().slice(0, 10), minutes: b.getUTCHours() * 60 + b.getUTCMinutes() };
}
const stamp = () => new Date().toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' });
const toMin = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return {};
  }
}
function saveState(state) {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  } catch (err) {
    console.error('[scheduler] บันทึกสถานะไม่ได้', err?.message);
  }
}

async function callJob(job) {
  try {
    const res = await fetch(`${BASE}${job.path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${SECRET}` },
      signal: AbortSignal.timeout(job.timeoutMs),
    });
    const text = await res.text().catch(() => '');
    // 502/503/504 = แอปกำลังรีสตาร์ต — งานรายวันจะถูกลองใหม่ในรอบถัดไป
    return { ok: res.ok, status: res.status, body: text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 300) };
  } catch (err) {
    return { ok: false, status: 0, body: err?.name === 'TimeoutError' ? 'หมดเวลารอคำตอบ' : (err?.message ?? String(err)) };
  }
}

function start() {
  const fresh = !fs.existsSync(STATE_FILE);
  const state = loadState();
  if (fresh) {
    // เปิดครั้งแรก: งานที่เลยเวลาของวันนี้ไปแล้วถือว่ารันแล้ว (ระบบเดิมรันไปแล้ว) — ไม่ส่งซ้ำ
    const now = bangkokNow();
    for (const job of JOBS) if (job.at && toMin(job.at) <= now.minutes) state[job.key] = now.date;
    saveState(state);
  }
  const running = new Set();
  let stopping = false;

  console.log(`[scheduler] ${stamp()} · เริ่มทำงาน → ${BASE} · งาน: ${JOBS.map((j) => `${j.name} (${j.at ?? `ทุก ${j.every} นาที`})`).join(', ')}`);

  async function run(job, label) {
    running.add(job.key);
    const res = await callJob(job);
    running.delete(job.key);
    if (job.at) {
      if (res.ok) {
        state[job.key] = label;
        saveState(state);
        console.log(`[scheduler] ${stamp()} · ${job.name} สำเร็จ`, res.body);
      } else {
        console.error(`[scheduler] ${stamp()} · ${job.name} ล้มเหลว (HTTP ${res.status}) — ${res.body} · จะลองใหม่รอบถัดไป`);
      }
      return;
    }
    // งานทุกนาที: บันทึกล็อกเฉพาะตอนมีงานจริงหรือผิดพลาด ไม่ให้ล็อกเต็มด้วยรอบว่าง
    if (!res.ok) {
      if (res.status !== 502 && res.status !== 503 && res.status !== 504 && res.status !== 0) console.error(`[scheduler] ${stamp()} · ${job.name} ล้มเหลว (HTTP ${res.status}) — ${res.body}`);
    } else if (!job.quiet || !/"processed":0[,}]/.test(res.body)) {
      console.log(`[scheduler] ${stamp()} · ${job.name}`, res.body);
    }
  }

  const lastSlot = {};
  const lastFailAt = {};
  function tick() {
    if (stopping) return;
    const now = bangkokNow();
    for (const job of JOBS) {
      if (running.has(job.key)) continue; // รอบก่อนยังไม่จบ ไม่ยิงซ้อน
      if (job.at) {
        const due = toMin(job.at);
        const late = now.minutes - due;
        if (late < 0 || late > CATCH_UP_MIN) continue;
        if (state[job.key] === now.date) continue; // วันนี้รันสำเร็จแล้ว
        // ล้มแล้วเว้น 2 นาทีก่อนลองใหม่ — ไม่ยิงถี่ตอนแอปล่ม
        if (lastFailAt[job.key] && Date.now() - lastFailAt[job.key] < 120_000) continue;
        lastFailAt[job.key] = Date.now();
        run(job, now.date).then(() => {
          if (state[job.key] === now.date) delete lastFailAt[job.key];
        });
      } else {
        const slot = `${now.date} ${Math.floor(now.minutes / job.every)}`;
        if (lastSlot[job.key] === slot) continue;
        lastSlot[job.key] = slot;
        run(job);
      }
    }
  }

  tick();
  const timer = setInterval(tick, TICK_MS);
  // บอกว่ายังมีชีวิตอยู่ทุกชั่วโมง — ดูใน pm2 logs office-cron ได้ว่าตัวจัดเวลาไม่ได้ค้าง
  const heartbeat = setInterval(() => console.log(`[scheduler] ${stamp()} · ทำงานปกติ`), 3600_000);

  const shutdown = (sig) => {
    stopping = true;
    clearInterval(timer);
    clearInterval(heartbeat);
    console.log(`[scheduler] ${stamp()} · ได้รับ ${sig} — ปิดตัว`);
    // ไม่ต้องรองานที่ยิงค้าง — ฝั่งแอปทำงานของมันต่อเอง และงานรายวันที่ยังไม่บันทึกว่าสำเร็จจะลองใหม่ตอนเปิด
    setTimeout(() => process.exit(0), 200);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

if (!SECRET) {
  console.error('[scheduler] ยังไม่ได้ตั้ง CRON_SECRET ในไฟล์ .env — รอ 1 นาทีแล้วออก (PM2 จะลองใหม่)');
  setTimeout(() => process.exit(1), 60_000);
} else {
  start();
}
