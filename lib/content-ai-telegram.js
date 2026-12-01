/**
 * ส่งรายงานคอนเทนต์ TikTok เข้า Telegram ของหัวข้อนั้นเอง (บอท + กลุ่มที่ตั้งไว้ในหน้าหัวข้อ)
 * ไม่ผ่านระบบแจ้งเตือนส่วนกลาง — แต่ละหัวข้อ/แบรนด์ส่งเข้ากลุ่มทีมคอนเทนต์ของตัวเอง
 */

import { prisma } from './db.js';
import { decrypt } from './crypto.js';
import { sendMessage, escapeHtml } from './telegram.js';
import { allContentTypes } from './content-ai-shared.js';

const appUrl = () => (process.env.APP_URL || 'http://localhost:3010').replace(/\/$/, '');
const LIMIT = 3900; // Telegram รับได้ 4096 ตัวอักษรต่อข้อความ — เผื่อท้ายข้อความไว้

export function contentTelegramText({ businessName, plan, url, customTypes }) {
  const types = allContentTypes(customTypes);
  const e = escapeHtml;
  const date = new Date().toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const head = [`🎬 <b>คอนเทนต์ TikTok · ${e(businessName)}</b>`, date, '', `📈 ${e(plan.trend_summary ?? '')}`].join('\n');
  const tail = [plan.tip_of_day ? `\n💡 ${e(plan.tip_of_day)}` : null, `\n<a href="${url}">ดูช็อต แคปชัน และรายละเอียดทั้งหมด</a>`].filter(Boolean).join('\n');

  const ideas = plan.ideas ?? [];
  let body = '';
  let shown = 0;
  for (const [n, i] of ideas.entries()) {
    const block = [
      '',
      `<b>#${n + 1} ${e(i.title)}</b> · ${e(types[i.content_type]?.short ?? i.content_type ?? '')}`,
      i.trend_used && i.trend_used !== 'ไม่อิงเทรนด์' ? `🔥 ${e(i.trend_used)}` : null,
      `🪝 ${e(i.hook)}`,
      `✍️ ${e(i.caption)}`,
      i.hashtags?.length ? e(i.hashtags.join(' ')) : null,
    ]
      .filter((x) => x !== null)
      .join('\n');
    if (head.length + body.length + block.length + tail.length + 40 > LIMIT) break;
    body += `\n${block}`;
    shown += 1;
  }
  const more = ideas.length - shown;
  return `${head}\n${body}${more > 0 ? `\n\n…และอีก ${more} ไอเดียในระบบ` : ''}\n${tail}`;
}

/** ส่งรายงานหนึ่งฉบับ — บันทึก sentAt หรือ sendError ลงรายงาน */
export async function sendReportToTelegram(profile, report) {
  const token = profile.telegramBotToken ? decrypt(profile.telegramBotToken) : null;
  if (!token || !profile.telegramChatId) return { ok: false, error: 'ยังไม่ได้ตั้งค่า Telegram ของหัวข้อนี้' };
  const res = await sendMessage({
    token,
    chatId: profile.telegramChatId,
    text: contentTelegramText({ businessName: profile.businessName, plan: report.plan ?? {}, customTypes: report.profileSnapshot?.customContentTypes ?? profile.customContentTypes, url: `${appUrl()}/content-ai/${profile.id}/${report.id}` }),
  });
  await prisma.contentReport.update({
    where: { id: report.id },
    data: res.ok ? { sentAt: new Date(), sendError: null } : { sendError: String(res.error).slice(0, 500) },
  });
  return res.ok ? { ok: true } : { ok: false, error: res.error };
}

/** ค่าที่หน้าจอเห็นได้ — ไม่มี token */
export function publicProfile(p) {
  if (!p) return p;
  const { telegramBotToken, ...rest } = p;
  return { ...rest, telegramConfigured: Boolean(telegramBotToken && p.telegramChatId) };
}
