/**
 * ตรวจโน้ตส่วนตัวบนปฏิทินและการเตือนทาง Telegram
 *   node scripts/check-calendar-notes.mjs
 *
 * ส่วนแรกตรวจการคิดเวลาเตือนโดยไม่แตะฐานข้อมูล ส่วนหลังยิงผ่าน API จริง
 * รวมถึงตรวจว่าโน้ตของคนหนึ่งไม่โผล่ในปฏิทินของอีกคน
 */

import 'dotenv/config';
import { TEST_OWNER, TEST_STAFF } from './test-accounts.mjs';
import pg from 'pg';
import { remindAtOf, normaliseTime, validateNote, toCalendarEvent } from '../lib/calendar-note.js';
import { isValidToken, maskToken, escapeHtml } from '../lib/telegram.js';

const BASE = process.env.BASE ?? 'http://localhost:3010';

let pass = 0;
let fail = 0;
const check = (label, condition, detail) => {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`);
  }
};

// ---- 1. เวลาเตือน --------------------------------------------------------------
console.log('\n1) การคิดเวลาเตือน');
const at9 = remindAtOf({ noteDate: '2026-09-01', startTime: '09:00', remindTelegram: true, remindMinutes: 0 });
check(
  'โน้ต 09:00 ไทย = 02:00 UTC',
  at9.toISOString() === '2026-09-01T02:00:00.000Z',
  at9.toISOString()
);

const early = remindAtOf({ noteDate: '2026-09-01', startTime: '09:00', remindTelegram: true, remindMinutes: 30 });
check('เตือนล่วงหน้า 30 นาที', early.toISOString() === '2026-09-01T01:30:00.000Z', early.toISOString());

const allDay = remindAtOf({ noteDate: '2026-09-01', startTime: null, remindTelegram: true, remindMinutes: 0 });
check('โน้ตทั้งวันยึด 09:00', allDay.toISOString() === '2026-09-01T02:00:00.000Z', allDay.toISOString());

const dayBefore = remindAtOf({ noteDate: '2026-09-01', startTime: '08:00', remindTelegram: true, remindMinutes: 1440 });
check('เตือนก่อน 1 วัน ข้ามวันถูก', dayBefore.toISOString() === '2026-08-31T01:00:00.000Z', dayBefore.toISOString());

check('ไม่ติ๊กเตือน = ไม่มีเวลาเตือน', remindAtOf({ noteDate: '2026-09-01', remindTelegram: false }) === null);
check('เวลา 25:00 ไม่ผ่าน', normaliseTime('25:00') === null);
check('เวลา 9:5 ไม่ผ่าน', normaliseTime('9:5') === null);
check('เวลา 9:05 ผ่านและเติมศูนย์', normaliseTime('9:05') === '09:05');

console.log('\n2) การตรวจข้อมูลโน้ต');
check('ไม่มีหัวข้อ = ไม่ผ่าน', validateNote({ noteDate: '2026-09-01', title: '  ' }) != null);
check('วันที่ผิดรูปแบบ = ไม่ผ่าน', validateNote({ noteDate: '1 ก.ย.', title: 'x' }) != null);
check('สีนอกรายการ = ไม่ผ่าน', validateNote({ noteDate: '2026-09-01', title: 'x', colorHex: '#000000' }) != null);
check('ข้อมูลครบ = ผ่าน', validateNote({ noteDate: '2026-09-01', title: 'นัดหมอ', startTime: '10:30' }) === null);

const event = toCalendarEvent({
  id: 'abc',
  noteDate: new Date('2026-09-01T00:00:00.000Z'),
  startTime: '10:30',
  title: 'นัดหมอ',
  colorHex: '#0d9488',
  remindTelegram: true,
});
check('แปลงเป็นเหตุการณ์บนปฏิทินได้', event.kind === 'note' && event.dates[0] === '2026-09-01', JSON.stringify(event));
check('หัวข้อมีเวลานำหน้า', event.title === '10:30 นัดหมอ', event.title);

console.log('\n3) ตรวจ token ของ Telegram');
check('token รูปแบบถูกต้อง', isValidToken('123456789:AAHkQwErTyUiOpAsDfGhJkLzXcVbNmQwErTy'));
check('token สั้นเกินไป ไม่ผ่าน', !isValidToken('123:abc'));
check('token ที่มีช่องว่าง ไม่ผ่าน', !isValidToken('123456789:AAHk QwErTyUiOpAsDfGhJkLzXcVbNm'));
check('ปิดบัง token แล้วไม่เห็นค่ากลาง', !maskToken('123456789:AAHkQwErTyUiOpAsDfGhJkLzXcVbNmQwErTy').includes('QwErTyUiOp'));
check('escape HTML กัน tag หลุด', escapeHtml('<b>x</b>') === '&lt;b&gt;x&lt;/b&gt;');

// ---- 4. ผ่าน API จริง ----------------------------------------------------------
console.log('\n4) เพิ่ม/แก้/ลบโน้ตผ่าน API');
const loginAs = async (email, password) => {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) return null;
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};

const owner = await loginAs(process.env.ADMIN_EMAIL ?? TEST_OWNER.email, process.env.ADMIN_PASSWORD ?? TEST_OWNER.password);
const staff = await loginAs(process.env.STAFF_EMAIL ?? TEST_STAFF.email, process.env.STAFF_PASSWORD ?? TEST_STAFF.password);
check('เข้าสู่ระบบทั้งสองบัญชี', Boolean(owner && staff));

const api = (cookie) => (p, i = {}) => fetch(`${BASE}${p}`, { ...i, headers: { cookie, ...(i.headers ?? {}) } });
const ownerApi = api(owner);
const staffApi = api(staff);

const today = new Date();
const noteDate = new Date(today.getTime() + 2 * 86_400_000).toISOString().slice(0, 10);
const month = noteDate.slice(0, 7);

const createRes = await ownerApi('/api/calendar/notes', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ noteDate, startTime: '10:30', title: 'โน้ตทดสอบ', detail: 'รายละเอียด', colorHex: '#2563eb' }),
});
const createdData = await createRes.json();
check('สร้างโน้ตได้', createRes.status === 201, JSON.stringify(createdData).slice(0, 160));
const noteId = createdData.note?.id;

const badRes = await ownerApi('/api/calendar/notes', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ noteDate, title: '' }),
});
check('โน้ตไม่มีหัวข้อถูกปฏิเสธ', badRes.status === 400, `HTTP ${badRes.status}`);

const remindRes = await ownerApi('/api/calendar/notes', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ noteDate, title: 'เตือนโดยไม่ผูกบอท', remindTelegram: true }),
});
check('ติ๊กเตือนทั้งที่ยังไม่ผูก Telegram ถูกปฏิเสธ', remindRes.status === 400, `HTTP ${remindRes.status}`);

const mine = await (await ownerApi(`/api/calendar/notes?year=${month.slice(0, 4)}&month=${Number(month.slice(5, 7))}`)).json();
check('เห็นโน้ตของตัวเอง', (mine.notes ?? []).some((n) => n.id === noteId));

const others = await (await staffApi(`/api/calendar/notes?year=${month.slice(0, 4)}&month=${Number(month.slice(5, 7))}`)).json();
check('คนอื่นไม่เห็นโน้ตของเรา', !(others.notes ?? []).some((n) => n.id === noteId), JSON.stringify(others).slice(0, 160));

const strayEdit = await staffApi(`/api/calendar/notes/${noteId}`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ title: 'แก้ของคนอื่น' }),
});
check('คนอื่นแก้โน้ตของเราไม่ได้ (404)', strayEdit.status === 404, `HTTP ${strayEdit.status}`);

const strayDelete = await staffApi(`/api/calendar/notes/${noteId}`, { method: 'DELETE' });
check('คนอื่นลบโน้ตของเราไม่ได้ (404)', strayDelete.status === 404, `HTTP ${strayDelete.status}`);

const patchRes = await ownerApi(`/api/calendar/notes/${noteId}`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ title: 'โน้ตที่แก้แล้ว', startTime: '14:00' }),
});
const patched = await patchRes.json();
check('แก้ไขโน้ตได้', patchRes.ok && patched.note?.title === 'โน้ตที่แก้แล้ว', JSON.stringify(patched).slice(0, 160));
check('แก้เวลาแล้วเก็บค่าใหม่', patched.note?.startTime === '14:00', patched.note?.startTime);

const calRes = await (await ownerApi(`/api/calendar?year=${month.slice(0, 4)}&month=${Number(month.slice(5, 7))}`)).json();
check(
  'โน้ตขึ้นบนปฏิทินรวม',
  (calRes.events ?? []).some((e) => e.kind === 'note' && e.noteId === noteId),
  JSON.stringify((calRes.events ?? []).filter((e) => e.kind === 'note')).slice(0, 160)
);

console.log('\n5) ตัวส่งการเตือน');
const dry = await (await ownerApi('/api/calendar/reminders?dryRun=1', { method: 'POST' })).json();
check('เรียกตัวส่งแบบ dry-run ได้', typeof dry.wouldSend === 'number', JSON.stringify(dry));

const cronNoSecret = await fetch(`${BASE}/api/cron/calendar-reminders`, { method: 'POST' });
check('cron ที่ไม่มีความลับ ถูกปฏิเสธ', [401, 503].includes(cronNoSecret.status), `HTTP ${cronNoSecret.status}`);

// ---- 6. เก็บกวาด ---------------------------------------------------------------
const delRes = await ownerApi(`/api/calendar/notes/${noteId}`, { method: 'DELETE' });
check('ลบโน้ตของตัวเองได้', delRes.status === 204, `HTTP ${delRes.status}`);

const url = new URL(process.env.DATABASE_URL);
url.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
await db.connect();
await db.query(`DELETE FROM calendar_notes WHERE title LIKE 'โน้ต%' OR title LIKE 'เตือนโดย%'`);
const left = await db.query(`SELECT COUNT(*)::int AS n FROM calendar_notes WHERE id = $1`, [noteId]);
check('ไม่มีโน้ตทดสอบค้างในฐานข้อมูล', left.rows[0].n === 0);
await db.end();

console.log(`\nสรุป: ผ่าน ${pass} · ไม่ผ่าน ${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
