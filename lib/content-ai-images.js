/**
 * ภาพตัวอย่างของแต่ละช็อตในไอเดียคอนเทนต์ — สร้างเมื่อผู้ใช้กดเท่านั้น (ภาพละราว 10 วินาที มีค่าใช้จ่าย)
 *
 * ไฟล์เก็บใน storage ใต้ company/<id>/content-ai/<reportId>/ · การจับคู่ช่อง → ไฟล์อยู่ใน
 * plan.scene_images = { "<idea>-<scene>": { key, mimeType, at } } อัปเดตด้วย jsonb (อะตอมมิก)
 * กดสร้างหลายช็อตพร้อมกันจึงไม่เขียนทับกัน
 *
 * เสิร์ฟผ่าน route ของระบบเอง (ไบต์วิ่งผ่าน Node) ไม่ใช่ลิงก์ R2 ตรง — บันทึกรายงานเป็นภาพ
 * (html-to-image) ต้องอ่านรูปจาก origin เดียวกัน และลิงก์ไม่หมดอายุในหน้าที่เปิดค้างไว้
 */
import { randomUUID } from 'node:crypto';
import { prisma } from './db.js';
import { generateImage } from './ai/providers.js';
import { putObject, deleteObject, readLocal, resolveDownloadUrl, storageMode } from './storage.js';

export const slotOf = (idea, scene) => `${idea}-${scene}`;
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

function scenePrompt(report, ideaIdx, sceneIdx) {
  const p = report.profileSnapshot ?? {};
  const idea = report.plan?.ideas?.[ideaIdx];
  const a = p.audience ?? {};
  return [
    'Storyboard reference frame for ONE shot of a vertical TikTok video (9:16).',
    'Photorealistic, natural lighting, looks like it was shot on a modern smartphone, Thailand setting, Thai people.',
    'Do NOT render any text, captions, subtitles, logos, watermarks or UI elements in the image.',
    '',
    `Business: ${[p.businessName, p.businessType, p.products].filter(Boolean).join(' · ')}`,
    a.ageRange || a.gender ? `Target audience: ${[a.ageRange && `age ${a.ageRange}`, a.gender, a.location].filter(Boolean).join(', ')}` : null,
    p.tone ? `Brand tone: ${p.tone}` : null,
    `Video idea: ${idea.title}`,
    idea.hook ? `Opening hook of the video: ${idea.hook}` : null,
    '',
    `Shot ${sceneIdx + 1} of ${idea.scenes.length} — depict exactly this shot:`,
    idea.scenes[sceneIdx],
    '',
    'The shot description is in Thai; interpret it faithfully (framing, subject, action, mood).',
  ]
    .filter((x) => x !== null)
    .join('\n');
}

/** สร้าง (หรือสร้างใหม่ทับ) ภาพของหนึ่งช็อต */
export async function generateSceneImage(report, ideaIdx, sceneIdx) {
  const idea = report.plan?.ideas?.[ideaIdx];
  if (!idea?.scenes?.[sceneIdx]) return { error: 'ไม่พบช็อตนี้ในรายงาน' };

  const res = await generateImage({ prompt: scenePrompt(report, ideaIdx, sceneIdx), aspectRatio: '9:16', signal: AbortSignal.timeout(120_000) });
  if (res.error) return res;
  const img = res.images[0];
  const slot = slotOf(ideaIdx, sceneIdx);
  const key = `company/${report.companyId}/content-ai/${report.id}/${slot}-${randomUUID().slice(0, 8)}.${EXT[img.mimeType] ?? 'png'}`;
  await putObject(key, Buffer.from(img.data, 'base64'), img.mimeType);

  const entry = { key, mimeType: img.mimeType, at: new Date().toISOString() };
  // รวมเข้า plan.scene_images แบบอะตอมมิก แล้วคืนค่าเดิมของช่องนี้มาลบไฟล์เก่าทิ้ง
  const rows = await prisma.$queryRawUnsafe(
    `WITH old AS (SELECT plan->'scene_images'->($2::text) AS prev FROM content_reports WHERE id = $1::uuid FOR UPDATE)
     UPDATE content_reports
        SET plan = jsonb_set(plan, '{scene_images}', COALESCE(plan->'scene_images', '{}'::jsonb) || jsonb_build_object($2::text, $3::jsonb))
      WHERE id = $1::uuid
     RETURNING (SELECT prev FROM old)::text AS prev`,
    report.id,
    slot,
    JSON.stringify(entry)
  );
  const prev = rows?.[0]?.prev ? JSON.parse(rows[0].prev) : null;
  if (prev?.key && prev.key !== key) deleteObject(prev.key).catch(() => {});
  return { slot, entry };
}

/** ไบต์ของภาพ — สำหรับ route ที่เสิร์ฟภาพ */
export async function readSceneImage(entry) {
  if (!entry?.key) return null;
  if (storageMode() === 'local') return readLocal(entry.key).catch(() => null);
  const r = await fetch(resolveDownloadUrl(entry.key)).catch(() => null);
  return r?.ok ? Buffer.from(await r.arrayBuffer()) : null;
}

/** ตอบเป็นรูป — แคชนานได้เพราะไฟล์ใหม่ได้ key ใหม่ (URL มี ?v=) */
export async function sceneImageResponse(report, slot) {
  const entry = report.plan?.scene_images?.[slot];
  const bytes = await readSceneImage(entry);
  if (!bytes) return new Response('not found', { status: 404 });
  return new Response(bytes, { headers: { 'content-type': entry.mimeType || 'image/png', 'cache-control': 'private, max-age=86400' } });
}

/** ลบไฟล์ภาพทั้งหมดของรายงาน (ใช้ตอนลบหัวข้อ) */
export async function deleteReportImages(plan) {
  for (const e of Object.values(plan?.scene_images ?? {})) if (e?.key) await deleteObject(e.key).catch(() => {});
}
