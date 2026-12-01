/**
 * PM2 — ตั้งค่าการรันบนเซิร์ฟเวอร์
 *
 * นามสกุล .cjs โดยจำเป็น: package.json ตั้ง "type": "module" ไว้ ถ้าตั้งชื่อไฟล์เป็น
 * .js แล้ว PM2 จะอ่านด้วย require() ไม่ได้ (ขึ้น "module is not defined")
 *
 * รันด้วย:
 *   pm2 start ecosystem.config.cjs
 *   pm2 save && pm2 startup     ← ให้กลับมาเองหลังเซิร์ฟเวอร์รีบูต
 *
 * เรียก next โดยตรงแทน `npm run start` — ถ้าผ่าน npm จะมีโพรเซส shell คั่นกลาง
 * ทำให้ pm2 reload/stop ส่งสัญญาณไปไม่ถึงตัวเซิร์ฟเวอร์จริง แล้วต้องรอ timeout ทุกครั้ง
 *
 * ค่าใน .env ไม่ต้องประกาศซ้ำที่นี่ — Next อ่าน .env / .env.production ให้เองตอนรัน
 */

module.exports = {
  apps: [
    {
      name: 'office',
      script: './node_modules/next/dist/bin/next',
      args: 'start -p 3010',
      cwd: __dirname,

      // fork หนึ่งโพรเซสก่อน — ระบบนี้ไม่มีสถานะค้างในหน่วยความจำ (ใช้ JWT + ฐานข้อมูล)
      // จึงขยายเป็น cluster ได้ทีหลังด้วยการเปลี่ยนสองบรรทัดนี้เป็น
      //   exec_mode: 'cluster', instances: 2
      exec_mode: 'fork',
      instances: 1,

      env: {
        NODE_ENV: 'production',
        PORT: '3010',
      },

      // รีสตาร์ทเมื่อกินหน่วยความจำเกิน — กันหน่วยความจำรั่วสะสมจนเครื่องล่ม
      max_memory_restart: '600M',
      // ล้มซ้ำ ๆ ตอนบูตแล้วหยุด ดีกว่าวนรีสตาร์ทจนล็อกเต็มดิสก์
      max_restarts: 10,
      min_uptime: '20s',
      restart_delay: 3000,

      time: true, // ใส่เวลากำกับทุกบรรทัดในล็อก
      out_file: './logs/office-out.log',
      error_file: './logs/office-error.log',
      merge_logs: true,
    },

    /**
     * ตัวจัดเวลางานประจำ (scripts/scheduler.mjs) — โพรเซสที่รันค้างตลอด สถานะ online เสมอ
     *   08:30 สรุปสิ่งที่ต้องตาม + เตือนโน้ตในปฏิทิน
     *   10:00 AI คอนเทนต์ TikTok เข้าคิวทุกหัวข้อที่เปิดอัตโนมัติ
     *   ทุกนาที ทำงานในคิว AI คอนเทนต์ทีละงาน
     *
     * เดิมใช้ cron_restart + autorestart: false (สคริปต์รันแล้วจบ) ซึ่ง PM2 แสดง "stopped" หลังรัน
     * ทุกรอบ และบางครั้งไม่ปลุกกลับมาอีกหลังรีบูต/รีสตาร์ต — งานหายเงียบ ๆ
     * เวลาคิดเป็นเวลาไทยในตัวสคริปต์ ไม่ขึ้นกับ timezone ของเครื่อง
     * รันมือครั้งเดียวยังใช้ `node scripts/run-cron.mjs` ได้เหมือนเดิม
     */
    {
      name: 'office-cron',
      script: './scripts/scheduler.mjs',
      cwd: __dirname,
      exec_mode: 'fork',
      instances: 1,
      autorestart: true,
      max_memory_restart: '200M',
      // ล้มแล้วรอนานขึ้นเรื่อย ๆ (สูงสุด ~15 วิ) แทนการหยุดถาวรหลังล้มครบจำนวนครั้ง
      exp_backoff_restart_delay: 1000,
      kill_timeout: 3000,
      env: { NODE_ENV: 'production' },
      time: true,
      out_file: './logs/cron-out.log',
      error_file: './logs/cron-error.log',
      merge_logs: true,
    },
  ],
};
