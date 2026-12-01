/**
 * คิวงาน AI คอนเทนต์ TikTok — ทุกงาน (กดสร้างเอง + รอบอัตโนมัติ 10:00) เข้าคิวเดียวในตาราง
 * content_reports แล้วทำทีละงาน
 *
 * ทำไมต้องมีคิว: งานหนึ่งเรียก AI สองครั้ง (~1 นาที) — รอบ 10:00 ที่มีหลายสิบหัวข้อ ถ้ายิงพร้อมกัน
 * จะชนโควตา/อัตราเรียกของ Gemini และคำขอ HTTP เดียวที่รันทุกหัวข้อต่อกันก็หมดเวลา
 *
 *   enqueue      สร้างแถว status=queued (หัวข้อละไม่เกิน 1 งานที่รอ/กำลังทำ)
 *   claimNext    หยิบงานถัดไป — pg_advisory_xact_lock ทำให้ทั้งระบบหยิบได้ทีละคน และมีงาน
 *                running ได้ไม่เกิน CONCURRENCY แม้มีหลายโพรเซส/หลายคำขอแย่งกัน
 *   drain        ทำงานในคิวต่อกันจนหมดหรือครบงบเวลา — เรียกจาก after() ของปุ่มสร้างเอง
 *                และจากตัวจัดเวลา (scripts/scheduler.mjs → /api/cron/content-queue ทุกนาที)
 *
 * ลำดับ: priority มากก่อน (กดสร้างเอง = 1, รอบอัตโนมัติ = 0) แล้วมาก่อนได้ก่อน
 * งานที่ค้าง running เกิน STALE_MS (เซิร์ฟเวอร์รีสตาร์ตกลางงาน) คืนเข้าคิวได้ 1 ครั้ง ครั้งที่สองถือว่าล้ม
 */

import { prisma } from './db.js';
import { scanTrends, planContent, snapshot } from './content-ai.js';
import { sendReportToTelegram } from './content-ai-telegram.js';

export const CONCURRENCY = 1;
const STALE_MS = 10 * 60_000;
const MAX_ATTEMPTS = 2;
const LOCK_KEY = 724001; // คีย์ advisory lock ของคิวนี้ (เลขใดก็ได้ที่ไม่ชนกับงานอื่น)

export const PRIORITY = { manual: 1, cron: 0 };

/** 00:00 ของวันนี้ตามเวลาไทย (UTC+7 ไม่มี DST) */
function bangkokDayStart(now = new Date()) {
  const b = new Date(now.getTime() + 7 * 3600_000);
  return new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate()) - 7 * 3600_000);
}

/** งานที่รอ/กำลังทำของหัวข้อนี้ (ถ้ามี) */
function openJob(profileId, db = prisma) {
  return db.contentReport.findFirst({ where: { profileId, status: { in: ['queued', 'running'] } }, orderBy: { createdAt: 'desc' } });
}

/**
 * เข้าคิว — หัวข้อที่มีงานรอ/กำลังทำอยู่แล้วคืนงานเดิม (กดซ้ำไม่เสียค่า AI ซ้ำ)
 * @returns {Promise<{ report?: object, existing?: boolean, error?: string }>}
 */
export async function enqueue({ profileId, trigger = 'manual', userId = null }) {
  const profile = await prisma.contentProfile.findUnique({ where: { id: profileId }, select: { id: true, companyId: true, isActive: true } });
  if (!profile || !profile.isActive) return { error: 'ไม่พบหัวข้อนี้ หรือถูกปิดใช้งานแล้ว' };
  const open = await openJob(profileId);
  if (open) return { report: open, existing: true };
  const report = await prisma.contentReport.create({
    data: { profileId, companyId: profile.companyId, trigger, status: 'queued', priority: PRIORITY[trigger] ?? 0, createdById: userId },
  });
  return { report, existing: false };
}

/** รอบอัตโนมัติ: เข้าคิวทุกหัวข้อที่เปิด autoDaily — วันละครั้ง (ยิงซ้ำในวันเดียวกันไม่เข้าคิวซ้ำ) */
export async function enqueueDaily({ companyId = null } = {}) {
  const profiles = await prisma.contentProfile.findMany({
    where: { isActive: true, autoDaily: true, ...(companyId ? { companyId } : {}) },
    select: { id: true, businessName: true },
    orderBy: { createdAt: 'asc' },
  });
  const since = bangkokDayStart();
  const doneToday = new Set(
    (
      await prisma.contentReport.findMany({
        where: { profileId: { in: profiles.map((p) => p.id) }, trigger: 'cron', createdAt: { gte: since } },
        select: { profileId: true },
      })
    ).map((r) => r.profileId)
  );
  const queued = [];
  const skipped = [];
  for (const p of profiles) {
    if (doneToday.has(p.id)) {
      skipped.push({ profile: p.businessName, reason: 'รอบวันนี้เข้าคิวไปแล้ว' });
      continue;
    }
    const r = await enqueue({ profileId: p.id, trigger: 'cron' });
    if (r.error || r.existing) skipped.push({ profile: p.businessName, reason: r.error ?? 'มีงานรอ/กำลังทำอยู่แล้ว' });
    else queued.push({ profile: p.businessName, reportId: r.report.id });
  }
  return { queued: queued.length, skipped: skipped.length, details: { queued, skipped } };
}

/** งานค้าง running นานเกิน — คืนเข้าคิว หรือปิดเป็นผิดพลาดเมื่อลองครบแล้ว */
async function recoverStale(tx) {
  const cutoff = new Date(Date.now() - STALE_MS);
  const stale = await tx.contentReport.findMany({
    where: { status: 'running', OR: [{ startedAt: { lt: cutoff } }, { startedAt: null, createdAt: { lt: cutoff } }] },
    select: { id: true, attempts: true },
  });
  for (const r of stale) {
    await tx.contentReport.update({
      where: { id: r.id },
      data:
        r.attempts < MAX_ATTEMPTS
          ? { status: 'queued', startedAt: null }
          : { status: 'error', error: 'ทำงานค้างเกินเวลา (เซิร์ฟเวอร์อาจรีสตาร์ตกลางงาน) — กดสร้างใหม่ได้', finishedAt: new Date() },
    });
  }
}

/** หยิบงานถัดไปจากคิว — null = คิวว่าง หรือมีงานกำลังทำครบ CONCURRENCY แล้ว */
export async function claimNext() {
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRawUnsafe(`SELECT 1 AS ok FROM pg_advisory_xact_lock(${LOCK_KEY})`);
      await recoverStale(tx);
      const running = await tx.contentReport.count({ where: { status: 'running' } });
      if (running >= CONCURRENCY) return null;
      const next = await tx.contentReport.findFirst({ where: { status: 'queued' }, orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }], select: { id: true } });
      if (!next) return null;
      return tx.contentReport.update({ where: { id: next.id }, data: { status: 'running', startedAt: new Date(), attempts: { increment: 1 } } });
    },
    { timeout: 20_000, maxWait: 20_000 }
  );
}

/** ทำงานหนึ่งงานที่หยิบมาแล้ว — กวาดเทรนด์ → วางแผน → บันทึก → ส่ง Telegram (ถ้าเปิด) */
export async function executeReport(job) {
  const fail = (message) =>
    prisma.contentReport.update({ where: { id: job.id }, data: { status: 'error', error: String(message).slice(0, 2000), finishedAt: new Date() } });
  try {
    const profile = await prisma.contentProfile.findUnique({ where: { id: job.profileId } });
    if (!profile || !profile.isActive) return fail('หัวข้อนี้ถูกลบหรือปิดใช้งานแล้ว');
    // เก็บข้อมูลหัวข้อ ณ ตอนทำจริง — แก้หัวข้อระหว่างรอคิวก็ได้ผลตามที่แก้
    await prisma.contentReport.update({ where: { id: job.id }, data: { profileSnapshot: snapshot(profile) } });

    const trends = await scanTrends(profile);
    if (trends.error) return fail(trends.error);
    // บันทึกผลกวาดเทรนด์ไว้ก่อน — หน้ารวมหัวข้อใช้บอกว่าตอนนี้อยู่ขั้น "คิดไอเดีย" แล้ว
    await prisma.contentReport.update({ where: { id: job.id }, data: { trendsRaw: trends.text, sources: trends.sources } });
    const planned = await planContent(profile, trends);
    if (planned.error) return fail(planned.error);

    const done = await prisma.contentReport.update({
      where: { id: job.id },
      data: { status: 'done', trendsRaw: trends.text, sources: trends.sources, plan: planned.plan, model: `${trends.model} + ${planned.model}`, finishedAt: new Date() },
    });
    if (profile.telegramEnabled) await sendReportToTelegram(profile, done);
    return done;
  } catch (err) {
    console.error('[content-queue] งานล้ม', job.id, err);
    return fail(err?.message ?? 'เกิดข้อผิดพลาด');
  }
}

let draining = false;

/**
 * ทำงานในคิวต่อกันจนคิวว่างหรือครบงบเวลา (ไม่หยิบงานใหม่เมื่อเลยงบแล้ว — งานที่ทำอยู่ทำจนจบ)
 * ในโพรเซสเดียวกันมีตัวทำงานได้ตัวเดียว · ข้ามโพรเซสกันด้วย advisory lock ใน claimNext
 */
export async function drain({ budgetMs = 100_000 } = {}) {
  if (draining) return { processed: 0, busy: true, remaining: await queuedCount() };
  draining = true;
  const started = Date.now();
  let processed = 0;
  try {
    while (Date.now() - started < budgetMs) {
      const job = await claimNext();
      if (!job) break;
      await executeReport(job);
      processed += 1;
    }
  } finally {
    draining = false;
  }
  return { processed, remaining: await queuedCount() };
}

export const queuedCount = () => prisma.contentReport.count({ where: { status: 'queued' } });

/** ลำดับในคิวของงานที่รออยู่ (1 = งานถัดไป) · 0 = กำลังทำ/เสร็จแล้ว */
export async function queuePosition(report) {
  if (report.status !== 'queued') return 0;
  const ahead = await prisma.contentReport.count({
    where: {
      status: 'queued',
      OR: [{ priority: { gt: report.priority } }, { priority: report.priority, createdAt: { lt: report.createdAt } }],
    },
  });
  return ahead + 1;
}
