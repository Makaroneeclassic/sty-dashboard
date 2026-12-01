/**
 * ส่งอีเมลออกจากระบบ
 *
 * รองรับสองแบบ เลือกอัตโนมัติจากค่าที่ตั้งไว้ใน .env:
 *
 *   1. **SMTP** (SMTP_HOST) — ที่ใช้กันมากที่สุดในไทยคือ Gmail / Google Workspace
 *      ต้องใช้ "รหัสผ่านสำหรับแอป" ไม่ใช่รหัสผ่านบัญชีจริง
 *   2. **Resend** (RESEND_API_KEY) — เรียกผ่าน HTTP ไม่ต้องเปิดพอร์ต SMTP
 *      เหมาะกับโฮสต์ที่บล็อกพอร์ต 465/587 ออกนอก
 *
 * ยังไม่ได้ตั้งค่า = คืน { ok: false, reason: 'not-configured' } ไม่ throw —
 * ปุ่มส่งอีเมลบนหน้าจอจะได้บอกผู้ใช้ว่า "ยังไม่ได้ตั้งค่าอีเมล" แทนที่จะขึ้น
 * ข้อผิดพลาดของระบบซึ่งอ่านแล้วไม่รู้ว่าต้องทำอะไรต่อ
 */

/** ตั้งค่าครบหรือยัง และใช้ช่องทางไหน */
export function mailerStatus() {
  if (process.env.SMTP_HOST) {
    return {
      ready: true,
      channel: 'smtp',
      from: process.env.MAIL_FROM || process.env.SMTP_USER || null,
      host: process.env.SMTP_HOST,
    };
  }
  if (process.env.RESEND_API_KEY) {
    return { ready: true, channel: 'resend', from: process.env.MAIL_FROM || null, host: 'api.resend.com' };
  }
  return { ready: false, channel: null, from: null, host: null };
}

/** ตรวจรูปแบบอีเมลแบบพอใช้ — ไม่ต้องครบตาม RFC แค่กันพิมพ์ผิดที่พบบ่อย */
export function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value ?? '').trim());
}

/**
 * @param {{to: string|string[], subject: string, html: string, text?: string,
 *          replyTo?: string, attachments?: Array<{filename: string, content: string, contentType?: string}>}} message
 * @returns {Promise<{ok: boolean, reason?: string, id?: string, error?: string}>}
 */
export async function sendMail(message) {
  const status = mailerStatus();
  if (!status.ready) return { ok: false, reason: 'not-configured' };

  const to = Array.isArray(message.to) ? message.to : [message.to];
  if (to.length === 0 || !to.every(isEmail)) return { ok: false, reason: 'bad-address' };

  const from = message.from || status.from;
  if (!from) return { ok: false, reason: 'no-sender' };

  try {
    if (status.channel === 'smtp') return await viaSmtp({ ...message, to, from });
    return await viaResend({ ...message, to, from });
  } catch (err) {
    return { ok: false, reason: 'send-failed', error: err?.message ?? String(err) };
  }
}

async function viaSmtp({ to, from, subject, html, text, replyTo, attachments = [] }) {
  // import แบบไดนามิกเพื่อไม่ให้ nodemailer ถูกลากเข้าไปในบันเดิลของหน้าเว็บ
  const { default: nodemailer } = await import('nodemailer');

  const port = Number(process.env.SMTP_PORT || 587);
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    // 465 คือ SMTPS (เข้ารหัสตั้งแต่เริ่ม) ส่วน 587 ใช้ STARTTLS ทีหลัง
    secure: port === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });

  const info = await transporter.sendMail({
    from,
    to: to.join(', '),
    subject,
    html,
    text: text ?? stripHtml(html),
    replyTo,
    attachments: attachments.map((a) => ({
      filename: a.filename,
      content: a.content,
      contentType: a.contentType,
    })),
  });

  return { ok: true, id: info.messageId };
}

async function viaResend({ to, from, subject, html, text, replyTo, attachments = [] }) {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to,
      subject,
      html,
      text: text ?? stripHtml(html),
      reply_to: replyTo,
      attachments: attachments.map((a) => ({
        filename: a.filename,
        content: Buffer.from(a.content).toString('base64'),
      })),
    }),
  });

  const body = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false, reason: 'send-failed', error: body?.message ?? `HTTP ${res.status}` };
  return { ok: true, id: body?.id };
}

function stripHtml(html) {
  return String(html ?? '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * อีเมลส่งเอกสารให้ลูกค้า
 *
 * ส่งเป็น **ลิงก์** ไม่ใช่ไฟล์แนบ PDF เพราะสองเหตุผล: ลิงก์เดียวกันนี้คือหน้าที่
 * ลูกค้ากดยืนยันใบเสนอราคาได้ในตัว และระบบบันทึกได้ว่าลูกค้าเปิดดูเมื่อไร
 * ซึ่งไฟล์แนบทำไม่ได้
 */
export function documentEmail({ docTypeLabel, docNumber, companyName, customerName, total, link, message, signerName }) {
  const safe = (v) => String(v ?? '').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]);

  const html = `
<div style="font-family:'Segoe UI',Tahoma,sans-serif;font-size:15px;color:#0f172a;line-height:1.75;max-width:560px">
  <p>เรียน ${safe(customerName)}</p>
  <p>${safe(message || `บริษัท${companyName} ขอส่ง${docTypeLabel}เลขที่ ${docNumber} ตามที่ได้ติดต่อกันไว้`)}</p>
  <table style="border-collapse:collapse;margin:16px 0;font-size:14px">
    <tr><td style="padding:4px 16px 4px 0;color:#64748b">เอกสาร</td><td>${safe(docTypeLabel)} ${safe(docNumber)}</td></tr>
    <tr><td style="padding:4px 16px 4px 0;color:#64748b">ยอดรวม</td><td>${safe(total)}</td></tr>
  </table>
  <p style="margin:24px 0">
    <a href="${safe(link)}" style="background:#1d4ed8;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;display:inline-block">
      เปิดดูเอกสาร
    </a>
  </p>
  <p style="color:#64748b;font-size:13px">
    ถ้าปุ่มกดไม่ได้ ให้คัดลอกลิงก์นี้ไปวางในเบราว์เซอร์:<br>
    <span style="word-break:break-all">${safe(link)}</span>
  </p>
  <p style="margin-top:24px">ขอแสดงความนับถือ<br>${safe(signerName || companyName)}</p>
</div>`.trim();

  return {
    subject: `${docTypeLabel} ${docNumber} จาก${companyName}`,
    html,
  };
}
