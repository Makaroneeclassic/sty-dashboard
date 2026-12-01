/**
 * ตรวจว่างานประจำวันยิงถึงแอปได้จริงไหม — รันบนเซิร์ฟเวอร์เมื่อ cron ล้ม
 *   node scripts/check-cron.mjs
 *
 * เทียบสองเส้นทางให้เห็นชัดว่า 502 มาจากไหน:
 *   127.0.0.1  → ถึงตัวแอปตรง ๆ ไม่ผ่าน nginx/Cloudflare
 *   APP_URL    → เส้นทางเดียวกับที่ผู้ใช้เข้าเว็บ (ผ่าน reverse proxy)
 *
 * ถ้า localhost ผ่านแต่ APP_URL ไม่ผ่าน แปลว่าปัญหาอยู่ที่ proxy ไม่ใช่ที่แอป
 * ใช้ ?dryRun=1 จึงไม่มีข้อความถูกส่งเข้ากลุ่ม LINE ระหว่างตรวจ
 */

import 'dotenv/config';

const PORT = process.env.PORT || '3010';
const SECRET = process.env.CRON_SECRET;

const TARGETS = [
  { label: 'ตรงไปที่แอป (127.0.0.1)', base: `http://127.0.0.1:${PORT}` },
  process.env.CRON_BASE_URL && { label: 'CRON_BASE_URL', base: process.env.CRON_BASE_URL },
  process.env.APP_URL && { label: 'ผ่าน reverse proxy (APP_URL)', base: process.env.APP_URL },
].filter(Boolean);

const PATHS = ['/api/cron/daily-digest', '/api/cron/calendar-reminders'];

console.log('\n=== ตรวจการเชื่อมต่อของงานประจำวัน ===\n');
if (!SECRET) {
  console.error('✗ ยังไม่ได้ตั้ง CRON_SECRET ใน .env — งานประจำวันจะไม่รันเลย');
  process.exitCode = 1;
} else {
  console.log(`  CRON_SECRET: ตั้งไว้แล้ว (${SECRET.length} ตัวอักษร)`);
  console.log(`  PORT: ${PORT}\n`);

  let problems = 0;
  let checked = 0;

  for (const target of TARGETS) {
    const base = target.base.replace(/\/$/, '');
    console.log(`— ${target.label}: ${base}`);

    for (const path of PATHS) {
      checked += 1;
      const started = Date.now();
      try {
        const res = await fetch(`${base}${path}?dryRun=1`, {
          method: 'POST',
          headers: { authorization: `Bearer ${SECRET}` },
          signal: AbortSignal.timeout(60_000),
        });
        const ms = Date.now() - started;
        const server = res.headers.get('server');
        const text = await res.text().catch(() => '');

        if (res.ok) {
          console.log(`    ✓ ${path} — HTTP ${res.status} (${ms} ms)${server ? ` · ตอบจาก ${server}` : ''}`);
        } else {
          problems += 1;
          const plain = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
          console.log(
            `    ✗ ${path} — HTTP ${res.status} (${ms} ms)${server ? ` · ตอบจาก ${server}` : ''}\n` +
              `        ${plain || '(ไม่มีเนื้อหา)'}`
          );
        }
      } catch (err) {
        problems += 1;
        console.log(`    ✗ ${path} — ติดต่อไม่ได้ (${Date.now() - started} ms): ${err?.message ?? err}`);
      }
    }
    console.log('');
  }

  if (problems === 0) {
    // ใช้รูปแบบเดียวกับสคริปต์ตรวจตัวอื่น เพื่อให้ตัวรันรวมอ่านผลได้โดยไม่ต้องรู้จักเป็นกรณีพิเศษ
    console.log(`สรุป: ผ่าน ${checked} · ไม่ผ่าน 0 — ทุกเส้นทางเรียกงานประจำวันได้ปกติ\n`);
  } else {
    console.log(
      `สรุป: ผ่าน ${checked - problems} · ไม่ผ่าน ${problems}\n\n` +
        'วิธีอ่านผล:\n' +
        '  · 127.0.0.1 ผ่าน แต่ APP_URL ไม่ผ่าน → ปัญหาอยู่ที่ nginx/Cloudflare ไม่ใช่ที่แอป\n' +
        '    (run-cron.mjs ยิงที่ 127.0.0.1 อยู่แล้ว จึงไม่กระทบงานประจำวัน)\n' +
        '  · 127.0.0.1 ไม่ผ่านด้วย → แอปไม่ได้ทำงานหรือฟังคนละพอร์ต ตรวจด้วย pm2 status\n' +
        '  · ได้ 401 → CRON_SECRET ใน .env ไม่ตรงกับที่แอปโหลดอยู่ (รีสตาร์ทแอปหลังแก้ .env)\n'
    );
    process.exitCode = 1;
  }
}
