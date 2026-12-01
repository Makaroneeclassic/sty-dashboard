/**
 * POST /api/ai/document — แปลงคำตอบของ AI เป็นไฟล์เอกสารที่ดาวน์โหลดได้
 *
 * body: { title?, content, format: 'docx' | 'md' | 'txt' }
 *
 * ทำไมไม่มี 'pdf': การแปลง HTML เป็น PDF ฝั่งเซิร์ฟเวอร์ต้องใช้เบราว์เซอร์ไร้หัว
 * (Chromium ~300 MB) ซึ่งไม่คุ้มกับสิ่งที่ได้ — ระบบนี้ใช้กล่องพิมพ์ของเบราว์เซอร์
 * แล้วเลือก "Save as PDF" เหมือนที่ใบเสนอราคาและสลิปเงินเดือนทำอยู่ ซึ่งได้
 * ภาษาไทยที่ตัดคำถูกต้องกว่าตัวแปลงฝั่งเซิร์ฟเวอร์ด้วย
 *
 * ไฟล์ .docx ที่สร้างเปิดได้ทั้ง Word, Google Docs, LibreOffice และ Pages
 */

import { authorize } from '@/lib/session';
import { buildDocx, safeFileName } from '@/lib/office';
import { writeAudit } from '@/lib/audit';
import { badRequest, readJson, routeError } from '@/lib/json';

const FORMATS = {
  docx: {
    label: 'Word',
    extension: 'docx',
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
  md: { label: 'Markdown', extension: 'md', contentType: 'text/markdown; charset=utf-8' },
  txt: { label: 'ข้อความ', extension: 'txt', contentType: 'text/plain; charset=utf-8' },
};

export async function POST(request) {
  const { session, response } = await authorize(request, 'ai.use');
  if (response) return response;

  const body = await readJson(request);
  const content = body?.content;
  const format = FORMATS[body?.format] ? body.format : 'docx';

  if (!content?.trim()) return badRequest('ไม่มีเนื้อหาที่จะบันทึกเป็นเอกสาร');
  if (content.length > 400_000) return badRequest('เนื้อหายาวเกินกว่าจะสร้างเป็นไฟล์ได้');

  // หัวเรื่องแรกในเนื้อหาใช้เป็นชื่อไฟล์ได้เลย ถ้าไม่ได้ส่งชื่อมา
  const title = body?.title?.trim() || firstHeading(content) || 'เอกสารจากผู้ช่วย AI';
  const spec = FORMATS[format];

  try {
    let data;
    if (format === 'docx') {
      data = buildDocx({
        title,
        // เอาหัวเรื่องแรกออกจากเนื้อ ไม่งั้นจะซ้ำกับชื่อเอกสารด้านบน
        markdown: stripFirstHeading(content, title),
        footer: `สร้างจากผู้ช่วย AI ของระบบหลังบ้าน · ${new Date().toLocaleDateString('th-TH', { dateStyle: 'long' })}`,
      });
    } else {
      data = Buffer.from(content, 'utf8');
    }

    const filename = safeFileName(title, spec.extension);

    writeAudit({
      session,
      action: 'ai.document.export',
      entityType: 'ai_document',
      after: { format, title, characters: content.length },
      request,
    }).catch(() => {});

    return new Response(data, {
      headers: {
        'content-type': spec.contentType,
        'content-disposition': `attachment; filename="${asciiName(filename)}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        'cache-control': 'no-store',
      },
    });
  } catch (err) {
    return routeError('[api/ai/document POST]', err);
  }
}

function firstHeading(text) {
  const match = /^\s*#{1,3}\s+(.+)$/m.exec(text);
  return match?.[1]?.trim() ?? null;
}

function stripFirstHeading(text, title) {
  const lines = text.split('\n');
  const index = lines.findIndex((l) => /^\s*#{1,3}\s+/.test(l));
  if (index === -1) return text;
  if (lines[index].replace(/^\s*#{1,3}\s+/, '').trim() !== title) return text;
  return lines.slice(index + 1).join('\n').replace(/^\n+/, '');
}

function asciiName(name) {
  const cleaned = name.replace(/[^\x20-\x7E]/g, '').replace(/["\\]/g, '').trim();
  return cleaned || 'document.docx';
}
