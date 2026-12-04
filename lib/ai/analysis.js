/**
 * วิเคราะห์ผลงานด้วย AI (เอกสารข้อ 10 — Phase 3)
 *
 * ต่างจากแชททั่วไปตรงที่ไม่มีใครพิมพ์คำถาม: ระบบดึงตัวเลขจริงจากฐานข้อมูล จัดเป็น
 * ตารางให้โมเดลอ่าน แล้วขอข้อสรุปที่เอาไปทำงานต่อได้
 *
 * หลักสองข้อที่ยึด:
 *   1. **ตัวเลขทั้งหมดมาจากฐานข้อมูล ไม่ใช่จากโมเดล** โมเดลได้รับตารางที่คำนวณ
 *      เสร็จแล้ว หน้าที่ของมันคือตีความ ไม่ใช่คิดเลข — ตัวเลขที่ผิดในรายงานผู้บริหาร
 *      แย่กว่าไม่มีรายงาน
 *   2. **ขอบเขตตามสิทธิ์ผู้เรียก** ใช้ companyScope เหมือนทุก query อื่นในระบบ
 */

import { prisma } from '@/lib/db';
import { companyScope } from '@/lib/session';
import { completeChat } from './providers';

const SYSTEM = `คุณคือนักวิเคราะห์ข้อมูลการตลาดที่ทำงานให้บริษัทไทย
คุณจะได้รับตารางตัวเลขจริงจากระบบหลังบ้าน หน้าที่ของคุณคือตีความและให้คำแนะนำที่ลงมือทำได้

กติกา:
- ใช้เฉพาะตัวเลขที่ให้มา ห้ามคิดเลขใหม่หรือเดาตัวเลขที่ไม่มีในตาราง
- ถ้าข้อมูลน้อยเกินกว่าจะสรุปได้ ให้บอกตรง ๆ ว่ายังสรุปไม่ได้และต้องเก็บข้อมูลอะไรเพิ่ม
- ตอบเป็นภาษาไทย ใช้ Markdown กระชับ ไม่เกิน 400 คำ
- โครงคำตอบ: **สรุปสั้น** (2-3 บรรทัด) → **สิ่งที่เห็นจากตัวเลข** (bullet)
  → **ควรทำต่อ** (bullet ที่ระบุการกระทำชัดเจน ไม่ใช่คำแนะนำลอย ๆ)
- อย่าเยินยอ ถ้าตัวเลขแย่ให้บอกว่าแย่และแย่ตรงไหน`;

/** ผลงานวิดีโอย้อนหลัง N เดือน จัดเป็นตารางให้โมเดลอ่าน */
export async function gatherVideoStats(session, { months = 3 } = {}) {
  const since = new Date();
  since.setMonth(since.getMonth() - months);
  since.setHours(0, 0, 0, 0);

  const scope = companyScope(session, 'video.manage');

  const performances = await prisma.videoPerformance.findMany({
    where: {
      video: { ...scope, deletedAt: null },
      postedAt: { gte: since },
    },
    include: {
      video: {
        select: {
          title: true,
          editor: { select: { firstName: true, nickname: true } },
          project: { select: { name: true, clientName: true } },
        },
      },
    },
    orderBy: { postedAt: 'asc' },
    take: 500,
  });

  if (performances.length === 0) return null;

  const num = (v) => Number(v ?? 0);
  const byPlatform = new Map();
  const byEditor = new Map();
  const byMonth = new Map();

  for (const p of performances) {
    const views = num(p.views);
    const engagement = num(p.likes) + num(p.comments) + num(p.shares) + num(p.saves);

    const bump = (map, key) => {
      const row = map.get(key) ?? { posts: 0, views: 0, engagement: 0, scoreSum: 0, scored: 0 };
      row.posts += 1;
      row.views += views;
      row.engagement += engagement;
      if (p.score != null) {
        row.scoreSum += num(p.score);
        row.scored += 1;
      }
      map.set(key, row);
    };

    bump(byPlatform, p.platform);
    bump(byEditor, p.video?.editor?.nickname || p.video?.editor?.firstName || 'ไม่ระบุผู้ตัดต่อ');
    bump(byMonth, p.postedAt ? p.postedAt.toISOString().slice(0, 7) : 'ไม่ระบุเดือน');
  }

  const top = [...performances]
    .sort((a, b) => num(b.views) - num(a.views))
    .slice(0, 5)
    .map((p) => ({
      title: p.video?.title ?? '-',
      platform: p.platform,
      views: num(p.views),
      engagement: num(p.likes) + num(p.comments) + num(p.shares) + num(p.saves),
      score: p.score != null ? num(p.score) : null,
      project: p.video?.project?.name ?? null,
    }));

  const worst = [...performances]
    .sort((a, b) => num(a.views) - num(b.views))
    .slice(0, 3)
    .map((p) => ({ title: p.video?.title ?? '-', platform: p.platform, views: num(p.views) }));

  return {
    months,
    totalPosts: performances.length,
    totalViews: performances.reduce((s, p) => s + num(p.views), 0),
    byPlatform: toRows(byPlatform),
    byEditor: toRows(byEditor),
    byMonth: toRows(byMonth).sort((a, b) => a.key.localeCompare(b.key)),
    top,
    worst,
  };
}

function toRows(map) {
  return [...map.entries()]
    .map(([key, r]) => ({
      key,
      posts: r.posts,
      views: r.views,
      engagement: r.engagement,
      // อัตราการมีส่วนร่วม — ตัวเลขที่เทียบข้ามแพลตฟอร์มได้ ต่างจากยอดวิวดิบ
      engagementRate: r.views > 0 ? Number(((r.engagement / r.views) * 100).toFixed(2)) : null,
      avgScore: r.scored > 0 ? Number((r.scoreSum / r.scored).toFixed(1)) : null,
    }))
    .sort((a, b) => b.views - a.views);
}

/** แปลงสถิติเป็นข้อความตารางที่โมเดลอ่านง่าย */
export function formatVideoStats(stats) {
  const n = (v) => Number(v ?? 0).toLocaleString('th-TH');

  const table = (title, rows, keyLabel) =>
    [
      `### ${title}`,
      `| ${keyLabel} | โพสต์ | วิว | มีส่วนร่วม | อัตรามีส่วนร่วม | คะแนนเฉลี่ย |`,
      '|---|---:|---:|---:|---:|---:|',
      ...rows.map(
        (r) =>
          `| ${r.key} | ${r.posts} | ${n(r.views)} | ${n(r.engagement)} | ` +
          `${r.engagementRate != null ? `${r.engagementRate}%` : '-'} | ${r.avgScore ?? '-'} |`
      ),
    ].join('\n');

  return [
    `ข้อมูลผลงานวิดีโอย้อนหลัง ${stats.months} เดือน`,
    `โพสต์ทั้งหมด ${stats.totalPosts} รายการ · ยอดวิวรวม ${n(stats.totalViews)}`,
    '',
    table('แยกตามแพลตฟอร์ม', stats.byPlatform, 'แพลตฟอร์ม'),
    '',
    table('แยกตามผู้ตัดต่อ', stats.byEditor, 'ผู้ตัดต่อ'),
    '',
    table('แยกตามเดือน', stats.byMonth, 'เดือน'),
    '',
    '### 5 คลิปที่วิวสูงสุด',
    ...stats.top.map(
      (t, i) =>
        `${i + 1}. ${t.title} — ${t.platform} · ${n(t.views)} วิว · มีส่วนร่วม ${n(t.engagement)}` +
        `${t.score != null ? ` · คะแนน ${t.score}` : ''}${t.project ? ` · โครงการ ${t.project}` : ''}`
    ),
    '',
    '### 3 คลิปที่วิวต่ำสุด',
    ...stats.worst.map((t, i) => `${i + 1}. ${t.title} — ${t.platform} · ${n(t.views)} วิว`),
  ].join('\n');
}

/**
 * วิเคราะห์ผลงานวิดีโอ
 * @returns {Promise<{analysis:string, stats:object, model:string}|{error:string}>}
 */
export async function analyseVideos(session, { months = 3, model } = {}) {
  const stats = await gatherVideoStats(session, { months });
  if (!stats) {
    return { error: `ยังไม่มีข้อมูลผลงานวิดีโอในช่วง ${months} เดือนที่ผ่านมา` };
  }

  const report = formatVideoStats(stats);
  const { text, error, model: used } = await completeChat({
    model,
    task: 'analysis',
    system: SYSTEM,
    messages: [
      {
        role: 'user',
        content:
          `${report}\n\n` +
          'วิเคราะห์ผลงานชุดนี้ให้หน่อย — แพลตฟอร์มไหนคุ้มที่สุด ผู้ตัดต่อคนไหนควรได้งานแบบไหน ' +
          'และเดือนหน้าควรปรับอะไรบ้าง',
      },
    ],
  });

  if (error) return { error };
  return { analysis: text, stats, model: used };
}

// -----------------------------------------------------------------------------
// พฤติกรรมการมาทำงานและการลา
// -----------------------------------------------------------------------------

const WORKFORCE_SYSTEM = `คุณคือที่ปรึกษาฝ่ายบุคคลที่ทำงานให้บริษัทไทย
คุณจะได้รับตารางสถิติการเข้างานและการลาจริงจากระบบลงเวลา หน้าที่ของคุณคือตีความและเสนอสิ่งที่ควรทำต่อ

กติกา:
- ใช้เฉพาะตัวเลขที่ให้มา ห้ามคิดเลขใหม่หรือเดาตัวเลขที่ไม่มีในตาราง
- ถ้าข้อมูลน้อยเกินกว่าจะสรุปได้ ให้บอกตรง ๆ ว่ายังสรุปไม่ได้และต้องเก็บข้อมูลอะไรเพิ่ม
- ตอบเป็นภาษาไทย ใช้ Markdown กระชับ ไม่เกิน 450 คำ
- โครงคำตอบ: **สรุปสั้น** (2-3 บรรทัด) → **สิ่งที่เห็นจากตัวเลข** (bullet)
  → **คนที่ควรคุยด้วย** (ระบุชื่อพร้อมเหตุผลจากตัวเลข) → **ควรทำต่อ** (การกระทำที่ชัดเจน)
- เรื่องคนต้องระวังคำพูด: ชี้ว่า "ตัวเลขผิดปกติตรงไหน" และ "ควรไปคุยเรื่องอะไร"
  ห้ามสรุปเจตนาหรือตัดสินนิสัยของใครจากตัวเลขอย่างเดียว — คนมาสายอาจมีเหตุที่ตารางไม่รู้
- อย่าเยินยอ ถ้าตัวเลขแย่ให้บอกว่าแย่และแย่ตรงไหน`;

const DAY_NAMES_TH = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];

/**
 * สถิติการเข้างานและการลาย้อนหลัง N เดือน จัดเป็นตารางให้โมเดลอ่าน
 *
 * ขอบเขตตามสิทธิ์ผู้เรียกเหมือนทุก query อื่น — ผู้บริหารที่ถือสิทธิ์ระดับ "ทุกบริษัท"
 * จึงเห็นภาพรวมทั้งเครือในครั้งเดียว ส่วนแอดมินเห็นเฉพาะบริษัทตัวเอง
 */
export async function gatherWorkforceStats(session, { months = 3 } = {}) {
  const since = new Date();
  since.setMonth(since.getMonth() - months);
  since.setHours(0, 0, 0, 0);

  const scope = companyScope(session, 'attendance.view');

  const [attendances, leaves] = await Promise.all([
    prisma.attendance.findMany({
      where: { ...scope, workDate: { gte: since } },
      select: {
        workDate: true,
        status: true,
        lateMinutes: true,
        earlyLeaveMinutes: true,
        workedMinutes: true,
        checkOutAt: true,
        checkInOutside: true,
        source: true,
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            nickname: true,
            department: { select: { name: true } },
          },
        },
        company: { select: { code: true } },
      },
      take: 20_000,
    }),
    prisma.leaveRequest.findMany({
      where: { ...scope, startDate: { gte: since }, status: { in: ['approved', 'pending'] } },
      select: {
        startDate: true,
        totalDays: true,
        status: true,
        leaveType: { select: { nameTh: true } },
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            nickname: true,
            department: { select: { name: true } },
          },
        },
      },
      take: 5_000,
    }),
  ]);

  if (attendances.length === 0 && leaves.length === 0) return null;

  const nameOf = (e) => (e?.nickname ? e.nickname : `${e?.firstName ?? ''} ${e?.lastName ?? ''}`.trim() || '-');

  /** ตัวสะสมต่อคน — สร้างช่องว่างครั้งเดียวแล้วบวกเข้าไป */
  const people = new Map();
  const pick = (employee) => {
    const key = employee?.id ?? 'unknown';
    if (!people.has(key)) {
      people.set(key, {
        name: nameOf(employee),
        department: employee?.department?.name ?? '-',
        days: 0,
        late: 0,
        lateMinutes: 0,
        earlyLeave: 0,
        noCheckOut: 0,
        outside: 0,
        manual: 0,
        workedMinutes: 0,
        leaveDays: 0,
        leaveRequests: 0,
        pendingLeave: 0,
      });
    }
    return people.get(key);
  };

  const byMonth = new Map();
  const byWeekday = new Map();
  let totalLate = 0;
  let totalWorkedMinutes = 0;
  let workedSamples = 0;

  for (const a of attendances) {
    const p = pick(a.employee);
    p.days += 1;
    if (a.status === 'late') {
      p.late += 1;
      totalLate += 1;
    }
    p.lateMinutes += a.lateMinutes ?? 0;
    if ((a.earlyLeaveMinutes ?? 0) > 0) p.earlyLeave += 1;
    if (!a.checkOutAt) p.noCheckOut += 1;
    if (a.checkInOutside) p.outside += 1;
    if (a.source === 'manual') p.manual += 1;
    if (a.workedMinutes != null) {
      p.workedMinutes += a.workedMinutes;
      totalWorkedMinutes += a.workedMinutes;
      workedSamples += 1;
    }

    const key = String(a.workDate).slice(0, 7);
    const m = byMonth.get(key) ?? { key, days: 0, late: 0, lateMinutes: 0, leaveDays: 0 };
    m.days += 1;
    if (a.status === 'late') m.late += 1;
    m.lateMinutes += a.lateMinutes ?? 0;
    byMonth.set(key, m);

    const wd = new Date(a.workDate).getUTCDay();
    const w = byWeekday.get(wd) ?? { wd, days: 0, late: 0 };
    w.days += 1;
    if (a.status === 'late') w.late += 1;
    byWeekday.set(wd, w);
  }

  let totalLeaveDays = 0;
  const byLeaveType = new Map();
  for (const l of leaves) {
    const p = pick(l.employee);
    const days = Number(l.totalDays ?? 0);
    p.leaveRequests += 1;
    if (l.status === 'pending') p.pendingLeave += 1;
    else p.leaveDays += days;

    if (l.status === 'approved') {
      totalLeaveDays += days;
      const name = l.leaveType?.nameTh ?? 'ไม่ระบุ';
      const t = byLeaveType.get(name) ?? { key: name, requests: 0, days: 0 };
      t.requests += 1;
      t.days += days;
      byLeaveType.set(name, t);

      const key = String(l.startDate).slice(0, 7);
      const m = byMonth.get(key) ?? { key, days: 0, late: 0, lateMinutes: 0, leaveDays: 0 };
      m.leaveDays += days;
      byMonth.set(key, m);
    }
  }

  const round1 = (v) => Math.round(v * 10) / 10;
  const rows = [...people.values()].map((p) => ({
    ...p,
    lateRate: p.days > 0 ? round1((p.late / p.days) * 100) : 0,
    avgWorkedHours: p.days > 0 ? round1(p.workedMinutes / 60 / p.days) : null,
  }));

  return {
    months,
    headcount: rows.length,
    totalRecords: attendances.length,
    totalLate,
    lateRate: attendances.length > 0 ? round1((totalLate / attendances.length) * 100) : 0,
    avgWorkedHours: workedSamples > 0 ? round1(totalWorkedMinutes / 60 / workedSamples) : null,
    totalLeaveDays: round1(totalLeaveDays),
    byMonth: [...byMonth.values()].sort((a, b) => a.key.localeCompare(b.key)),
    byWeekday: [...byWeekday.values()]
      .sort((a, b) => a.wd - b.wd)
      .map((w) => ({
        key: DAY_NAMES_TH[w.wd],
        days: w.days,
        late: w.late,
        lateRate: w.days > 0 ? round1((w.late / w.days) * 100) : 0,
      })),
    byLeaveType: [...byLeaveType.values()].sort((a, b) => b.days - a.days),
    // เรียงจากมาสายบ่อยที่สุด — คนที่ต้องคุยด้วยอยู่หัวตารางเสมอ
    people: rows.sort((a, b) => b.lateRate - a.lateRate || b.late - a.late).slice(0, 40),
  };
}

export function formatWorkforceStats(stats) {
  const n = (v) => Number(v ?? 0).toLocaleString('th-TH');

  return [
    `ข้อมูลการเข้างานและการลาย้อนหลัง ${stats.months} เดือน`,
    `พนักงานที่มีข้อมูล ${stats.headcount} คน · บันทึกลงเวลา ${n(stats.totalRecords)} วัน · ` +
      `มาสาย ${n(stats.totalLate)} ครั้ง (${stats.lateRate}%) · ` +
      `ลาที่อนุมัติแล้วรวม ${stats.totalLeaveDays} วัน` +
      (stats.avgWorkedHours != null ? ` · ทำงานเฉลี่ยวันละ ${stats.avgWorkedHours} ชม.` : ''),
    '',
    '### แยกตามเดือน',
    '| เดือน | วันที่ลงเวลา | มาสาย | นาทีสายรวม | วันลา |',
    '|---|---:|---:|---:|---:|',
    ...stats.byMonth.map(
      (m) => `| ${m.key} | ${n(m.days)} | ${n(m.late)} | ${n(m.lateMinutes)} | ${m.leaveDays ?? 0} |`
    ),
    '',
    '### แยกตามวันในสัปดาห์',
    '| วัน | วันที่ลงเวลา | มาสาย | อัตรามาสาย |',
    '|---|---:|---:|---:|',
    ...stats.byWeekday.map((w) => `| ${w.key} | ${n(w.days)} | ${n(w.late)} | ${w.lateRate}% |`),
    '',
    '### แยกตามประเภทการลา (เฉพาะที่อนุมัติแล้ว)',
    '| ประเภท | จำนวนใบ | รวมวัน |',
    '|---|---:|---:|',
    ...stats.byLeaveType.map((t) => `| ${t.key} | ${t.requests} | ${t.days} |`),
    '',
    '### รายคน (เรียงตามอัตรามาสาย)',
    '| ชื่อ | แผนก | วันที่ลงเวลา | มาสาย | อัตรามาสาย | นาทีสายรวม | กลับก่อน | ลืมกดออก | กดนอกพื้นที่ | กรอกย้อนหลัง | ชม./วัน | วันลา | ใบลารออนุมัติ |',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
    ...stats.people.map(
      (p) =>
        `| ${p.name} | ${p.department} | ${p.days} | ${p.late} | ${p.lateRate}% | ${n(p.lateMinutes)} | ` +
        `${p.earlyLeave} | ${p.noCheckOut} | ${p.outside} | ${p.manual} | ${p.avgWorkedHours ?? '-'} | ` +
        `${p.leaveDays} | ${p.pendingLeave} |`
    ),
  ].join('\n');
}

/**
 * วิเคราะห์พฤติกรรมการมาทำงานและการลา
 * @returns {Promise<{analysis:string, stats:object, model:string}|{error:string}>}
 */
export async function analyseWorkforce(session, { months = 3, model } = {}) {
  const stats = await gatherWorkforceStats(session, { months });
  if (!stats) {
    return { error: `ยังไม่มีข้อมูลการเข้างานหรือการลาในช่วง ${months} เดือนที่ผ่านมา` };
  }

  const report = formatWorkforceStats(stats);
  const { text, error, model: used } = await completeChat({
    model,
    task: 'analysis',
    system: WORKFORCE_SYSTEM,
    messages: [
      {
        role: 'user',
        content:
          `${report}\n\n` +
          'วิเคราะห์ให้หน่อย — ภาพรวมวินัยการเข้างานเป็นอย่างไร มีรูปแบบอะไรที่ควรสังเกต ' +
          '(เช่น สายกระจุกวันไหน เดือนไหนแย่ลง แผนกไหนต่างจากที่อื่น) ใครที่ควรเข้าไปคุยด้วยและคุยเรื่องอะไร ' +
          'และมีอะไรที่เป็นปัญหาของ "ระบบ" มากกว่าปัญหาของคน (เช่น ลืมกดออกเยอะผิดปกติ หรือกรอกย้อนหลังบ่อย)',
      },
    ],
  });

  if (error) return { error };
  return { analysis: text, stats, model: used };
}
