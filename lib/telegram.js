/**
 * แจ้งเตือนส่วนตัวทาง Telegram
 *
 * ต่างจาก lib/line.js ตรงที่ **บอทเป็นของแต่ละคน ไม่ใช่ของบริษัท** — ผู้ใช้สร้างบอท
 * ของตัวเองกับ @BotFather แล้วเอา token มาใส่ในหน้าโปรไฟล์ ระบบเก็บ token เข้ารหัสไว้
 * แล้วส่งข้อความเข้าห้องแชทระหว่างเขากับบอทของเขาเอง
 *
 * เหตุที่ไม่ใช้บอทกลางของบริษัท: โน้ตบนปฏิทินเป็นเรื่องส่วนตัว ("นัดหมอ", "วันเกิดแม่")
 * ถ้าใช้บอทกลาง แอดมินที่ถือ token จะอ่านประวัติการส่งของทุกคนได้ และการที่บริษัท
 * ต้องรู้ chat id ส่วนตัวของพนักงานทุกคนก็ไม่จำเป็นตั้งแต่แรก
 *
 * ทุกฟังก์ชันคืนผลลัพธ์เป็น object ไม่โยน error — การเตือนต้องไม่ทำให้การบันทึกโน้ตพัง
 */

const API = 'https://api.telegram.org';

/** รูปแบบ token ของ Telegram: <bot_id>:<secret> */
const TOKEN_PATTERN = /^\d{6,}:[A-Za-z0-9_-]{30,}$/;

export function isValidToken(token) {
  return TOKEN_PATTERN.test(String(token ?? '').trim());
}

/**
 * ปิดบัง token สำหรับแสดงบนหน้าจอ — เห็นแค่พอให้รู้ว่าใส่ตัวไหนไว้
 * เลขหน้าโคลอนคือ id ของบอทซึ่งไม่เป็นความลับ ส่วนหลังโคลอนคือกุญแจจริง
 */
export function maskToken(token) {
  const value = String(token ?? '');
  const [botId, secret] = value.split(':');
  if (!secret) return '••••••';
  return `${botId}:${secret.slice(0, 3)}••••${secret.slice(-3)}`;
}

async function call(token, method, payload) {
  try {
    const res = await fetch(`${API}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload ?? {}),
      signal: AbortSignal.timeout(10_000),
    });
    const body = await res.json().catch(() => ({}));

    if (!res.ok || body.ok === false) {
      return { ok: false, error: describeError(res.status, body) };
    }
    return { ok: true, result: body.result };
  } catch (err) {
    return {
      ok: false,
      error: err?.name === 'TimeoutError' ? 'Telegram ไม่ตอบกลับภายในเวลาที่กำหนด' : `เรียก Telegram ไม่สำเร็จ: ${err?.message}`,
    };
  }
}

/** แปลข้อความผิดพลาดของ Telegram เป็นสิ่งที่ผู้ใช้ทำอะไรต่อได้ */
function describeError(status, body) {
  const detail = body?.description ?? `HTTP ${status}`;
  if (status === 401) return 'Token ไม่ถูกต้องหรือถูกยกเลิกแล้ว — สร้างใหม่จาก @BotFather';
  if (/chat not found/i.test(detail)) return 'ยังไม่พบห้องแชท — ทักบอทของคุณด้วยคำว่า /start ก่อนแล้วลองใหม่';
  if (/bot was blocked/i.test(detail)) return 'คุณบล็อกบอทนี้ไว้ — ปลดบล็อกใน Telegram แล้วลองใหม่';
  return detail;
}

/** ข้อมูลบอท ใช้ตรวจว่า token ใช้ได้จริงและบอทชื่ออะไร */
export async function getBotInfo(token) {
  const res = await call(token, 'getMe');
  if (!res.ok) return res;
  return { ok: true, username: res.result?.username ?? null, name: res.result?.first_name ?? null };
}

/**
 * หา chat id จากข้อความที่ผู้ใช้ทักบอทไว้
 *
 * เป็นวิธีที่ไม่ต้องให้ผู้ใช้ไปตามหาตัวเลข chat id เอง ซึ่งเป็นขั้นที่คนติดกันมากที่สุด
 * เวลาตั้งบอท Telegram — แค่ทักบอทว่า /start แล้วกดปุ่มตรวจหาในระบบ
 *
 * ใช้ข้อความล่าสุดเป็นหลัก เพราะถ้ามีหลายห้อง ห้องที่เพิ่งทักคือห้องที่ตั้งใจ
 */
export async function findChatId(token) {
  const res = await call(token, 'getUpdates', { limit: 20, allowed_updates: ['message'] });
  if (!res.ok) return res;

  const updates = Array.isArray(res.result) ? [...res.result].reverse() : [];
  for (const update of updates) {
    const chat = update?.message?.chat;
    if (chat?.id) {
      return { ok: true, chatId: String(chat.id), chatName: chat.first_name ?? chat.title ?? null };
    }
  }
  return {
    ok: false,
    error: 'ยังไม่พบข้อความถึงบอท — เปิด Telegram ทักบอทของคุณด้วยคำว่า /start แล้วกดตรวจหาอีกครั้ง',
  };
}

/**
 * ส่งข้อความหาผู้ใช้
 * @param {{token: string, chatId: string, text: string}} opts
 */
export async function sendMessage({ token, chatId, text }) {
  if (!token || !chatId) return { ok: false, error: 'ยังไม่ได้ตั้งค่า Telegram' };
  return call(token, 'sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    // ลิงก์ในข้อความไม่ต้องมีการ์ดพรีวิว — เตือนความจำสั้น ๆ อ่านง่ายกว่า
    disable_web_page_preview: true,
  });
}

/** ข้อความเตือนโน้ตบนปฏิทิน */
export function noteReminderText(note) {
  const when = note.startTime ? `เวลา ${note.startTime} น.` : 'ตลอดทั้งวัน';
  const date = new Date(note.noteDate).toLocaleDateString('th-TH', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  return [
    `🔔 <b>${escapeHtml(note.title)}</b>`,
    `${date} · ${when}`,
    note.detail ? `\n${escapeHtml(note.detail)}` : null,
    '\n<i>โน้ตส่วนตัวจากปฏิทินในระบบ</i>',
  ]
    .filter(Boolean)
    .join('\n');
}

/** ข้อความทดสอบตอนผูกบอทครั้งแรก */
export function testMessageText(name) {
  return [
    '✅ <b>เชื่อมต่อ Telegram สำเร็จ</b>',
    `สวัสดีคุณ${escapeHtml(name ?? '')}`,
    '',
    'ต่อจากนี้โน้ตส่วนตัวบนปฏิทินที่ติ๊กแจ้งเตือนไว้ จะถูกส่งมาที่ห้องนี้',
  ].join('\n');
}

/**
 * แปลง Flex Message ของ LINE เป็นข้อความ Telegram
 *
 * เหตุการณ์ในระบบถูกประกอบเป็น Flex ไว้ที่ lib/flex.js ที่เดียว (หัวข้อ · แถวข้อมูล ·
 * ปุ่มเปิดในระบบ) การเพิ่มช่องทาง Telegram จึงไม่ควรไปเขียนข้อความชุดที่สองคู่ขนาน
 * ให้ต้องตามแก้ทั้งสองที่ทุกครั้งที่เพิ่มเหตุการณ์ใหม่ — อ่านโครงเดิมแล้วแปลงเอาดีกว่า
 *
 * ใช้ altText เป็นทางถอยเมื่อรูปแบบ Flex เปลี่ยนไปจนเดินไม่ถูก — altText คือสิ่งที่
 * LINE เองใช้ตอนแสดงผลไม่ได้ จึงเป็นสรุปที่อ่านรู้เรื่องอยู่แล้วเสมอ
 */
export function flexToText(message) {
  const fallback = escapeHtml(message?.altText ?? 'แจ้งเตือนจากระบบ');
  const bubble = message?.contents;
  if (!bubble || typeof bubble !== 'object') return fallback;

  const texts = (box) => collectText(box).filter(Boolean);

  const header = texts(bubble.header);
  const title = header[0] ?? message?.altText ?? 'แจ้งเตือนจากระบบ';
  const subtitle = header[1] ?? null;

  const lines = [`🔔 <b>${escapeHtml(title)}</b>`];
  if (subtitle) lines.push(escapeHtml(subtitle));

  // แถวในเนื้อการ์ดมาเป็นคู่ label/value อยู่แล้ว (ดู row() ใน lib/flex.js)
  const body = pairs(bubble.body);
  if (body.length) {
    lines.push('');
    for (const [label, value] of body) {
      lines.push(label ? `${escapeHtml(label)} ${emphasise(value)}` : emphasise(value));
    }
  }

  const links = collectLinks(bubble.footer);
  if (links.length) {
    lines.push('');
    // ลิงก์เป็นข้อความที่กดได้ในตัว ไม่ต้องโชว์ URL ยาว ๆ ให้รกจอ
    for (const link of links) lines.push(`👉 <a href="${escapeHtml(link.uri)}">${escapeHtml(link.label)}</a>`);
  }

  const note = texts(bubble.footer).filter((t) => !links.some((l) => l.label === t));
  if (note.length) lines.push('', `<i>${escapeHtml(note.join(' · '))}</i>`);

  const out = lines.join('\n').trim();
  return out || fallback;
}

/**
 * เน้นค่าในแถว — เบอร์โทรและเลขบัญชีทำเป็นบล็อกโค้ด
 *
 * Telegram ให้แตะที่ <code> แล้วคัดลอกได้ทันที ซึ่งตรงกับสิ่งที่คนอ่านแจ้งเตือน
 * ต้องทำต่อจริง ๆ — เห็นเบอร์ลูกค้าในกลุ่มแล้วต้องโทรกลับ การพิมพ์ตามทีละหลัก
 * จากหน้าจอคือจุดที่พลาดกันบ่อยที่สุด
 *
 * จับเฉพาะค่าที่เป็นตัวเลขล้วน (เว้นวรรค/ขีดได้) ความยาว 8–20 ตัว เพื่อไม่ให้
 * ยอดเงินหรือจำนวนวันกลายเป็นบล็อกโค้ดไปด้วย
 */
function emphasise(value) {
  const text = String(value ?? '');
  const digits = text.replace(/[\s-]/g, '');
  const looksLikePhone = /^[0-9+]{8,20}$/.test(digits);
  return looksLikePhone
    ? `<code>${escapeHtml(text)}</code>`
    : `<b>${escapeHtml(text)}</b>`;
}

/** ข้อความทั้งหมดในกล่อง ไล่ลงไปทุกชั้น */
function collectText(node) {
  if (!node || typeof node !== 'object') return [];
  if (node.type === 'text') return [node.text];
  if (Array.isArray(node.contents)) return node.contents.flatMap(collectText);
  return [];
}

/** กล่อง layout=baseline ที่มีข้อความสองชิ้น = คู่ label/value */
function pairs(node) {
  if (!node || !Array.isArray(node.contents)) return [];
  const out = [];
  for (const child of node.contents) {
    const texts = collectText(child).filter(Boolean);
    if (texts.length >= 2) out.push([texts[0], texts.slice(1).join(' ')]);
    else if (texts.length === 1) out.push([null, texts[0]]);
  }
  return out;
}

function collectLinks(node) {
  if (!node || typeof node !== 'object') return [];
  if (node.type === 'button' && node.action?.uri) {
    return [{ label: node.action.label ?? 'เปิดในระบบ', uri: node.action.uri }];
  }
  if (Array.isArray(node.contents)) return node.contents.flatMap(collectLinks);
  return [];
}

/** ข้อความทดสอบตอนผูกห้องของทีม */
export function chatTestText(chatName, companyName) {
  return [
    '✅ <b>เชื่อมต่อห้องนี้กับระบบแล้ว</b>',
    `ห้อง: ${escapeHtml(chatName ?? '-')}`,
    companyName ? `บริษัท: ${escapeHtml(companyName)}` : null,
    '',
    'เหตุการณ์ที่ผูกไว้กับห้องนี้จะถูกส่งมาที่นี่',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Telegram parse_mode=HTML รับแท็กบางตัว — อักขระพิเศษจึงต้อง escape ก่อนเสมอ */
export function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
