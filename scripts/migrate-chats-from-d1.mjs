/**
 * ย้ายประวัติแชท AI จาก Cloudflare D1 กลับเข้าฐานข้อมูลหลัก (PostgreSQL)
 *   node scripts/migrate-chats-from-d1.mjs [--dry]
 *
 * ใช้ตอนเลิกใช้ D1 แล้วอยากให้ทั้งระบบเหลือฐานข้อมูลเดียว — ตรงข้ามกับ
 * migrateChatsToD1() ใน lib/ai/store.js ที่ย้ายไปอีกทาง
 *
 * **ไม่ลบข้อมูลบน D1** คัดลอกอย่างเดียว ถ้าย้ายแล้วพบปัญหา ยังกลับไปเปิด D1
 * ใช้ต่อได้ทันทีโดยไม่เสียอะไร — การลบต้นทางทิ้งตั้งแต่รอบแรกไม่มีข้อดีอะไรเลย
 *
 * เขียนแบบ idempotent: บทสนทนาที่มีอยู่แล้วใน PostgreSQL จะถูกข้าม รันซ้ำได้
 */

import 'dotenv/config';
import pg from 'pg';

const DRY = process.argv.includes('--dry');

const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const apiToken = process.env.CLOUDFLARE_API_TOKEN;
const databaseId = process.env.D1_DATABASE_ID;

if (!accountId || !apiToken || !databaseId) {
  console.error(
    '❌ ยังไม่ได้ตั้งค่า Cloudflare D1 ใน .env — ถ้าถอดค่าออกไปแล้วแปลว่าไม่มีอะไรต้องย้าย'
  );
  process.exitCode = 1;
} else {
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`;

  async function d1(sql, params = []) {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { authorization: `Bearer ${apiToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ sql, params }),
    });
    const body = await res.json();
    if (!res.ok || !body.success) {
      throw new Error(body.errors?.[0]?.message ?? `D1 ตอบกลับ HTTP ${res.status}`);
    }
    return body.result?.[0]?.results ?? [];
  }

  const url = new URL(process.env.DATABASE_URL);
  url.searchParams.delete('sslmode');
  const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
  await db.connect();

  console.log(`\n=== ย้ายประวัติแชทจาก D1 → PostgreSQL${DRY ? ' (ทดลอง ไม่เขียนจริง)' : ''} ===\n`);
  console.log(`  ปลายทาง: ${url.host}${url.pathname}`);

  const conversations = await d1(
    `SELECT * FROM ai_conversations WHERE deleted_at IS NULL ORDER BY created_at`
  );
  console.log(`  พบบนต้นทาง: ${conversations.length} บทสนทนา\n`);

  let moved = 0;
  let skipped = 0;
  let movedMessages = 0;
  let orphaned = 0;

  for (const conv of conversations) {
    const { rows: exists } = await db.query(`SELECT id FROM ai_conversations WHERE id = $1`, [conv.id]);
    if (exists.length > 0) {
      skipped += 1;
      continue;
    }

    // แถวที่อ้างถึงผู้ใช้หรือบริษัทที่ถูกลบไปแล้ว เขียนลง PostgreSQL ไม่ได้เพราะติด
    // foreign key — ข้ามไปพร้อมรายงาน ดีกว่าให้ทั้งสคริปต์ล้มกลางทาง
    const { rows: userOk } = await db.query(`SELECT id FROM users WHERE id = $1`, [conv.user_id]);
    const { rows: companyOk } = await db.query(`SELECT id FROM companies WHERE id = $1`, [conv.company_id]);
    if (userOk.length === 0 || companyOk.length === 0) {
      orphaned += 1;
      console.log(`  ⚠ ข้าม "${conv.title}" — ไม่พบผู้ใช้หรือบริษัทเจ้าของบทสนทนานี้แล้ว`);
      continue;
    }

    const messages = await d1(
      `SELECT * FROM ai_messages WHERE conversation_id = ? ORDER BY created_at`,
      [conv.id]
    );

    if (DRY) {
      console.log(`  · จะย้าย "${conv.title}" (${messages.length} ข้อความ)`);
      moved += 1;
      movedMessages += messages.length;
      continue;
    }

    try {
      await db.query('BEGIN');
      await db.query(
        `INSERT INTO ai_conversations
           (id, "companyId", "userId", title, provider, model, "isPinned", "messageCount",
            "lastMessageAt", "createdAt", "updatedAt", "deletedAt")
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NULL)`,
        [
          conv.id,
          conv.company_id,
          conv.user_id,
          conv.title ?? 'การสนทนาใหม่',
          conv.provider ?? 'xai',
          conv.model ?? '',
          Boolean(conv.is_pinned),
          Number(conv.message_count ?? messages.length),
          conv.last_message_at ?? null,
          conv.created_at,
          conv.updated_at ?? conv.created_at,
        ]
      );

      for (const m of messages) {
        await db.query(
          `INSERT INTO ai_messages
             (id, "conversationId", role, content, provider, model, "promptTokens",
              "completionTokens", "latencyMs", "errorMessage", attachments, "createdAt")
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [
            m.id,
            m.conversation_id,
            m.role,
            m.content ?? '',
            m.provider ?? null,
            m.model ?? null,
            m.prompt_tokens ?? null,
            m.completion_tokens ?? null,
            m.latency_ms ?? null,
            m.error_message ?? null,
            m.attachments ?? null,
            m.created_at,
          ]
        );
      }
      await db.query('COMMIT');
      moved += 1;
      movedMessages += messages.length;
      console.log(`  ✓ "${conv.title}" — ${messages.length} ข้อความ`);
    } catch (err) {
      await db.query('ROLLBACK');
      console.log(`  ✗ "${conv.title}" — ${err.message}`);
    }
  }

  console.log(
    `\nสรุป: ย้าย ${moved} บทสนทนา (${movedMessages} ข้อความ) · ` +
      `มีอยู่แล้ว ${skipped} · ข้ามเพราะเจ้าของถูกลบ ${orphaned}`
  );

  if (!DRY && moved > 0) {
    const { rows: [after] } = await db.query(
      `SELECT count(*)::int AS conversations,
              (SELECT count(*)::int FROM ai_messages) AS messages
         FROM ai_conversations WHERE "deletedAt" IS NULL`
    );
    console.log(`ตอนนี้ใน PostgreSQL: ${after.conversations} บทสนทนา · ${after.messages} ข้อความ`);
    console.log(
      '\nขั้นตอนต่อไป: ลบ (หรือคอมเมนต์) CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN และ\n' +
        'D1_DATABASE_ID ใน .env แล้วรีสตาร์ทเซิร์ฟเวอร์ — ระบบจะอ่าน/เขียนแชทที่ PostgreSQL แทน\n' +
        'ข้อมูลบน D1 ยังอยู่ครบ ไม่ได้ถูกลบ'
    );
  }

  await db.end();
}
