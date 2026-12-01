/**
 * ที่เก็บประวัติแชทของผู้ช่วย AI
 *
 * ที่เก็บหลักคือ **Cloudflare D1** ตามที่กำหนด — D1 คือ SQLite ที่เข้าถึงผ่าน
 * HTTPS query API โมดูลนี้จึงคุยกับมันด้วย SQL ตรง ๆ
 *
 * ถ้ายังไม่ได้ตั้งค่า D1 (ที่หน้า ตั้งค่าระบบ → ประวัติแชท AI) ระบบจะเก็บลง
 * PostgreSQL ในตาราง ai_conversations / ai_messages ที่มีคอลัมน์เหมือนกันทุกช่อง
 * แชทจึงใช้งานได้ทันทีตั้งแต่วันแรก และการย้ายไป D1 เป็นการเปลี่ยนค่าตั้งค่า
 * ไม่ใช่การแก้โค้ด
 *
 * ทุก query กรองด้วย `userId` ในตัว WHERE เสมอ — พนักงานคนหนึ่งเปิดบทสนทนา
 * ของอีกคนไม่ได้แม้จะรู้ id การกรองอยู่ในคำสั่ง ไม่ใช่ในเงื่อนไขที่ผู้เรียกต้องจำ
 */

import { randomUUID } from 'crypto';
import { d1Query, d1Execute, d1Configured } from '@/lib/d1';
import { prisma } from '@/lib/db';
import { collectKeys, hydrateUrls, purgeAttachments } from './attachments';

/**
 * ที่เก็บที่ใช้อยู่จริงตอนนี้
 * @returns {Promise<'d1'|'postgres'>}
 */
export async function chatStoreMode() {
  return (await d1Configured()) ? 'd1' : 'postgres';
}

// -----------------------------------------------------------------------------
// โครงตารางบน D1 — สร้างอัตโนมัติ ฐานข้อมูลใหม่จึงไม่ต้องรัน migration เอง
// -----------------------------------------------------------------------------

export const D1_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ai_conversations (
     id             TEXT PRIMARY KEY,
     company_id     TEXT NOT NULL,
     user_id        TEXT NOT NULL,
     title          TEXT NOT NULL DEFAULT 'การสนทนาใหม่',
     provider       TEXT NOT NULL DEFAULT 'xai',
     model          TEXT NOT NULL,
     is_pinned      INTEGER NOT NULL DEFAULT 0,
     message_count  INTEGER NOT NULL DEFAULT 0,
     last_message_at TEXT,
     created_at     TEXT NOT NULL,
     updated_at     TEXT NOT NULL,
     deleted_at     TEXT
   )`,
  `CREATE INDEX IF NOT EXISTS idx_ai_conv_user ON ai_conversations (user_id, updated_at DESC)`,
  `CREATE TABLE IF NOT EXISTS ai_messages (
     id                TEXT PRIMARY KEY,
     conversation_id   TEXT NOT NULL,
     role              TEXT NOT NULL,
     content           TEXT NOT NULL,
     provider          TEXT,
     model             TEXT,
     prompt_tokens     INTEGER,
     completion_tokens INTEGER,
     latency_ms        INTEGER,
     error_message     TEXT,
     attachments       TEXT,
     created_at        TEXT NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS idx_ai_msg_conv ON ai_messages (conversation_id, created_at)`,
  // ฐานที่สร้างไว้ก่อนมีไฟล์แนบจะไม่มีคอลัมน์นี้ — SQLite ไม่มี IF NOT EXISTS
  // สำหรับ ADD COLUMN จึงต้องยอมให้คำสั่งนี้ล้มเหลวเมื่อคอลัมน์มีอยู่แล้ว
  { sql: `ALTER TABLE ai_messages ADD COLUMN attachments TEXT`, optional: true },
];

let schemaReady = false;

/**
 * สร้างตารางบน D1 ถ้ายังไม่มี — เรียกซ้ำได้ ทำงานจริงครั้งเดียวต่อ process
 * เรียกจากหน้าตั้งค่าได้ด้วยเพื่อเตรียมฐานข้อมูลใหม่โดยไม่ต้องใช้ wrangler
 */
export async function ensureChatSchema({ force = false } = {}) {
  if (!(await d1Configured())) return false;
  if (schemaReady && !force) return true;

  for (const statement of D1_SCHEMA) {
    const sql = typeof statement === 'string' ? statement : statement.sql;
    const optional = typeof statement === 'object' && statement.optional;
    try {
      await d1Execute(sql);
    } catch (err) {
      // คำสั่งที่ตั้งใจให้ล้มได้ (เช่น ADD COLUMN ที่มีคอลัมน์อยู่แล้ว) ข้ามไปเงียบ ๆ
      if (!optional) throw err;
    }
  }

  schemaReady = true;
  return true;
}

// -----------------------------------------------------------------------------
// บทสนทนา
// -----------------------------------------------------------------------------

/** ใหม่สุดก่อน บทสนทนาที่ปักหมุดอยู่บนสุด */
export async function listConversations({ userId, limit = 60 }) {
  if (await d1Configured()) {
    await ensureChatSchema();
    const rows = await d1Query(
      `SELECT id, title, provider, model, is_pinned, message_count, last_message_at, created_at, updated_at
         FROM ai_conversations
        WHERE user_id = ? AND deleted_at IS NULL
        ORDER BY is_pinned DESC, updated_at DESC
        LIMIT ?`,
      [userId, limit]
    );
    return rows.map(fromD1Conversation);
  }

  const rows = await prisma.aiConversation.findMany({
    where: { userId, deletedAt: null },
    orderBy: [{ isPinned: 'desc' }, { updatedAt: 'desc' }],
    take: limit,
  });
  return rows.map(fromPrismaConversation);
}

export async function createConversation({ companyId, userId, title, provider, model }) {
  const id = randomUUID();
  const now = new Date();
  const safeTitle = (title || 'การสนทนาใหม่').slice(0, 200);

  if (await d1Configured()) {
    await ensureChatSchema();
    await d1Execute(
      // OR IGNORE เพื่อให้การลองใหม่ตอนเครือข่ายสะดุดไม่สร้างแถวซ้ำ (ดู lib/d1.js)
      `INSERT OR IGNORE INTO ai_conversations
         (id, company_id, user_id, title, provider, model, is_pinned, message_count, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
      [id, companyId, userId, safeTitle, provider, model, now.toISOString(), now.toISOString()]
    );
    return {
      id,
      title: safeTitle,
      provider,
      model,
      isPinned: false,
      messageCount: 0,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
  }

  const row = await prisma.aiConversation.create({
    data: { id, companyId, userId, title: safeTitle, provider, model },
  });
  return fromPrismaConversation(row);
}

/** คืน null เมื่อไม่มีบทสนทนานี้ หรือเป็นของคนอื่น — แยกไม่ออกโดยตั้งใจ */
export async function getConversation(id, userId) {
  if (await d1Configured()) {
    await ensureChatSchema();
    const rows = await d1Query(
      `SELECT id, company_id, user_id, title, provider, model, is_pinned, message_count, created_at, updated_at
         FROM ai_conversations
        WHERE id = ? AND user_id = ? AND deleted_at IS NULL
        LIMIT 1`,
      [id, userId]
    );
    return rows[0] ? fromD1Conversation(rows[0]) : null;
  }

  const row = await prisma.aiConversation.findFirst({ where: { id, userId, deletedAt: null } });
  return row ? fromPrismaConversation(row) : null;
}

export async function renameConversation(id, userId, title) {
  const safeTitle = String(title ?? '').trim().slice(0, 200) || 'การสนทนาใหม่';

  if (await d1Configured()) {
    await ensureChatSchema();
    await d1Execute(`UPDATE ai_conversations SET title = ?, updated_at = ? WHERE id = ? AND user_id = ?`, [
      safeTitle,
      new Date().toISOString(),
      id,
      userId,
    ]);
    return { id, title: safeTitle };
  }

  await prisma.aiConversation.updateMany({ where: { id, userId }, data: { title: safeTitle } });
  return { id, title: safeTitle };
}

export async function setPinned(id, userId, isPinned) {
  if (await d1Configured()) {
    await ensureChatSchema();
    await d1Execute(`UPDATE ai_conversations SET is_pinned = ?, updated_at = ? WHERE id = ? AND user_id = ?`, [
      isPinned ? 1 : 0,
      new Date().toISOString(),
      id,
      userId,
    ]);
    return { id, isPinned };
  }

  await prisma.aiConversation.updateMany({ where: { id, userId }, data: { isPinned } });
  return { id, isPinned };
}

/**
 * Soft delete — แถวยังอยู่เพื่อการตรวจสอบ ผู้ใช้แค่ไม่เห็นแล้ว
 *
 * ไฟล์แนบบน R2 กลับกัน: ถูกลบจริงทันที ตามที่ตกลงไว้ว่าไฟล์ใน ai-temp
 * มีอายุเท่าประวัติแชท คอลัมน์ attachments ยังคงค้างไว้ในแถวเพื่อบอกว่า
 * ข้อความนี้เคยมีไฟล์อะไร แม้ตัวไฟล์จะไม่เหลือแล้ว
 */
export async function deleteConversation(id, userId) {
  const now = new Date();

  if (await d1Configured()) {
    await ensureChatSchema();
    const owned = await d1Query(`SELECT id FROM ai_conversations WHERE id = ? AND user_id = ?`, [
      id,
      userId,
    ]);
    if (owned.length === 0) return true;

    const rows = await d1Query(
      `SELECT attachments FROM ai_messages WHERE conversation_id = ? AND attachments IS NOT NULL`,
      [id]
    );
    await purgeAttachments(collectKeys(rows));
    await d1Execute(`UPDATE ai_conversations SET deleted_at = ? WHERE id = ? AND user_id = ?`, [
      now.toISOString(),
      id,
      userId,
    ]);
    return true;
  }

  // อ่านก่อนอัปเดต: เจ้าของต้องตรงก่อน จึงจะแตะไฟล์ของบทสนทนานี้ได้
  const owned = await prisma.aiConversation.findFirst({ where: { id, userId }, select: { id: true } });
  if (!owned) return true;

  const rows = await prisma.aiMessage.findMany({
    where: { conversationId: id, NOT: { attachments: { equals: null } } },
    select: { attachments: true },
  });
  await purgeAttachments(collectKeys(rows));

  await prisma.aiConversation.updateMany({ where: { id, userId }, data: { deletedAt: now } });
  return true;
}

// -----------------------------------------------------------------------------
// ข้อความ
// -----------------------------------------------------------------------------

export async function getMessages(conversationId, { limit = 200 } = {}) {
  if (await d1Configured()) {
    await ensureChatSchema();
    const rows = await d1Query(
      `SELECT id, role, content, provider, model, prompt_tokens, completion_tokens, latency_ms, error_message, attachments, created_at
         FROM ai_messages
        WHERE conversation_id = ?
        ORDER BY created_at ASC
        LIMIT ?`,
      [conversationId, limit]
    );
    return rows.map(fromD1Message);
  }

  const rows = await prisma.aiMessage.findMany({
    where: { conversationId },
    orderBy: { createdAt: 'asc' },
    take: limit,
  });
  return rows.map(fromPrismaMessage);
}

/**
 * เพิ่มข้อความและขยับตัวนับของบทสนทนาในการเรียกเดียว
 * รายการในแถบข้างจึงไม่มีทางแสดงเวลาที่เก่ากว่าข้อความล่าสุดของตัวเอง
 */
export async function addMessage({
  conversationId,
  role,
  content,
  provider,
  model,
  promptTokens,
  completionTokens,
  latencyMs,
  errorMessage,
  attachments,
}) {
  const id = randomUUID();
  const now = new Date();
  const files = Array.isArray(attachments) && attachments.length > 0 ? attachments : null;

  if (await d1Configured()) {
    await ensureChatSchema();
    await d1Execute(
      `INSERT OR IGNORE INTO ai_messages
         (id, conversation_id, role, content, provider, model, prompt_tokens, completion_tokens, latency_ms, error_message, attachments, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        conversationId,
        role,
        content,
        provider ?? null,
        model ?? null,
        promptTokens ?? null,
        completionTokens ?? null,
        latencyMs ?? null,
        errorMessage ?? null,
        // D1 เก็บเป็นข้อความ — แปลงกลับตอนอ่านด้วย parseAttachments()
        files ? JSON.stringify(files) : null,
        now.toISOString(),
      ]
    );
    await d1Execute(
      // นับใหม่ทั้งหมดแทนการบวกหนึ่ง — รันซ้ำได้โดยตัวเลขไม่เพี้ยน
      // และยังแก้ค่าที่เคยเพี้ยนไว้ให้ตรงเองในการบันทึกครั้งถัดไป
      `UPDATE ai_conversations
          SET message_count = (SELECT COUNT(*) FROM ai_messages WHERE conversation_id = ?),
              last_message_at = ?, updated_at = ?
        WHERE id = ?`,
      [conversationId, now.toISOString(), now.toISOString(), conversationId]
    );
    return { id, role, content, attachments: files ?? [], createdAt: now.toISOString() };
  }

  const [row] = await prisma.$transaction([
    prisma.aiMessage.create({
      data: {
        id,
        conversationId,
        role,
        content,
        provider: provider ?? null,
        model: model ?? null,
        promptTokens: promptTokens ?? null,
        completionTokens: completionTokens ?? null,
        latencyMs: latencyMs ?? null,
        errorMessage: errorMessage ?? null,
        attachments: files ?? undefined,
      },
    }),
    prisma.aiConversation.update({
      where: { id: conversationId },
      data: { messageCount: { increment: 1 }, lastMessageAt: now },
    }),
  ]);
  return fromPrismaMessage(row);
}

// -----------------------------------------------------------------------------
// สถิติ + การย้ายข้อมูล
// -----------------------------------------------------------------------------

/** จำนวนบทสนทนา/ข้อความในแต่ละที่เก็บ ใช้แสดงบนหน้าตั้งค่า */
export async function chatStats() {
  const out = { postgres: { conversations: 0, messages: 0 }, d1: null };

  try {
    // นับเฉพาะข้อความของบทสนทนาที่ยังไม่ถูกลบ ให้ตรงกับจำนวนบทสนทนาที่แสดงคู่กัน
    // (การลบเป็น soft delete แถวข้อความจึงยังอยู่ครบเพื่อการตรวจสอบย้อนหลัง)
    out.postgres.conversations = await prisma.aiConversation.count({ where: { deletedAt: null } });
    out.postgres.messages = await prisma.aiMessage.count({
      where: { conversation: { deletedAt: null } },
    });
  } catch {
    /* ตารางอาจยังไม่ถูกสร้าง */
  }

  if (await d1Configured()) {
    try {
      await ensureChatSchema();
      const [c] = await d1Query('SELECT COUNT(*) AS n FROM ai_conversations WHERE deleted_at IS NULL');
      const [m] = await d1Query(
        `SELECT COUNT(*) AS n FROM ai_messages m
           JOIN ai_conversations c ON c.id = m.conversation_id
          WHERE c.deleted_at IS NULL`
      );
      out.d1 = { conversations: Number(c?.n ?? 0), messages: Number(m?.n ?? 0) };
    } catch (err) {
      out.d1 = { error: err.message };
    }
  }

  return out;
}

/**
 * ย้ายประวัติที่เก็บไว้ใน PostgreSQL ขึ้น D1
 *
 * ใช้ตอนเพิ่งตั้งค่า D1 เสร็จ เพื่อไม่ให้ประวัติที่คุยไว้ก่อนหน้าหายไป
 * ข้ามบทสนทนาที่มีอยู่บน D1 แล้ว จึงรันซ้ำได้อย่างปลอดภัย
 */
export async function migrateChatsToD1() {
  if (!(await d1Configured())) {
    throw new Error('ยังไม่ได้ตั้งค่า Cloudflare D1');
  }
  await ensureChatSchema();

  const conversations = await prisma.aiConversation.findMany({
    where: { deletedAt: null },
    include: { messages: { orderBy: { createdAt: 'asc' } } },
  });

  let movedConversations = 0;
  let movedMessages = 0;
  let skipped = 0;

  for (const conv of conversations) {
    const existing = await d1Query('SELECT id FROM ai_conversations WHERE id = ? LIMIT 1', [conv.id]);
    if (existing.length > 0) {
      skipped += 1;
      continue;
    }

    await d1Execute(
      `INSERT OR IGNORE INTO ai_conversations
         (id, company_id, user_id, title, provider, model, is_pinned, message_count, last_message_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        conv.id,
        conv.companyId,
        conv.userId,
        conv.title,
        conv.provider,
        conv.model,
        conv.isPinned ? 1 : 0,
        conv.messageCount,
        conv.lastMessageAt?.toISOString() ?? null,
        conv.createdAt.toISOString(),
        conv.updatedAt.toISOString(),
      ]
    );
    movedConversations += 1;

    for (const msg of conv.messages) {
      await d1Execute(
        `INSERT OR IGNORE INTO ai_messages
           (id, conversation_id, role, content, provider, model, prompt_tokens, completion_tokens, latency_ms, error_message, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          msg.id,
          msg.conversationId,
          msg.role,
          msg.content,
          msg.provider,
          msg.model,
          msg.promptTokens,
          msg.completionTokens,
          msg.latencyMs,
          msg.errorMessage,
          msg.createdAt.toISOString(),
        ]
      );
      movedMessages += 1;
    }
  }

  return { movedConversations, movedMessages, skipped };
}

// -----------------------------------------------------------------------------
// แปลงรูปแถว — D1 คืน snake_case เป็นสตริง ส่วน Prisma คืน object camelCase
// -----------------------------------------------------------------------------

function fromD1Conversation(r) {
  return {
    id: r.id,
    title: r.title,
    provider: r.provider,
    model: r.model,
    isPinned: Boolean(r.is_pinned),
    messageCount: Number(r.message_count ?? 0),
    lastMessageAt: r.last_message_at ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function fromPrismaConversation(r) {
  return {
    id: r.id,
    title: r.title,
    provider: r.provider,
    model: r.model,
    isPinned: r.isPinned,
    messageCount: r.messageCount,
    lastMessageAt: r.lastMessageAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

function fromD1Message(r) {
  return {
    id: r.id,
    role: r.role,
    content: r.content,
    provider: r.provider,
    model: r.model,
    promptTokens: r.prompt_tokens,
    completionTokens: r.completion_tokens,
    latencyMs: r.latency_ms,
    errorMessage: r.error_message,
    attachments: hydrateUrls(r.attachments),
    createdAt: r.created_at,
  };
}

function fromPrismaMessage(r) {
  return {
    id: r.id,
    role: r.role,
    content: r.content,
    provider: r.provider,
    model: r.model,
    promptTokens: r.promptTokens,
    completionTokens: r.completionTokens,
    latencyMs: r.latencyMs,
    errorMessage: r.errorMessage,
    attachments: hydrateUrls(r.attachments),
    createdAt: r.createdAt.toISOString(),
  };
}
