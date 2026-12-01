/**
 * PATCH  /api/content-ai/profiles/:id — แก้ข้อมูลธุรกิจ / เปิด-ปิดรายงานอัตโนมัติ
 * DELETE /api/content-ai/profiles/:id — ลบโปรไฟล์ (รายงานของโปรไฟล์นี้ถูกลบตาม)
 */
import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { parseProfileInput } from '@/lib/content-ai-input';
import { publicProfile } from '@/lib/content-ai-telegram';
import { deleteReportImages } from '@/lib/content-ai-images';
import { ok, badRequest, forbidden, notFound, readJson, routeError } from '@/lib/json';

async function load(session, id) {
  const p = await prisma.contentProfile.findUnique({ where: { id } });
  if (!p) return { error: notFound('ไม่พบโปรไฟล์นี้') };
  if (!ownsCompany(session, p.companyId, 'content.ai')) return { error: forbidden() };
  return { profile: p };
}

export async function PATCH(request, { params }) {
  const { session, response } = await authorize(request, 'content.ai');
  if (response) return response;
  const { id } = await params;
  const body = (await readJson(request)) ?? {};
  try {
    const { profile, error } = await load(session, id);
    if (error) return error;
    // สลับแค่รายงานอัตโนมัติ ไม่ต้องส่งทั้งฟอร์ม
    const data = Object.keys(body).length === 1 && 'autoDaily' in body ? { autoDaily: Boolean(body.autoDaily) } : parseProfileInput(body);
    if (typeof data === 'string') return badRequest(data);
    const updated = await prisma.contentProfile.update({ where: { id }, data });
    await writeAudit({ session, action: 'content.profile.update', entityType: 'content_profile', entityId: id, after: { name: updated.businessName, autoDaily: updated.autoDaily }, companyId: profile.companyId, request });
    return ok({ profile: publicProfile(updated) });
  } catch (err) {
    return routeError('[api/content-ai/profiles/:id PATCH]', err);
  }
}

export async function DELETE(request, { params }) {
  const { session, response } = await authorize(request, 'content.ai');
  if (response) return response;
  const { id } = await params;
  try {
    const { profile, error } = await load(session, id);
    if (error) return error;
    // ภาพตัวอย่างช็อตอยู่ใน storage ไม่ได้ลบตามแถวในฐานข้อมูล — ลบไฟล์ก่อน
    const reports = await prisma.contentReport.findMany({ where: { profileId: id }, select: { plan: true } });
    for (const r of reports) await deleteReportImages(r.plan);
    await prisma.contentProfile.delete({ where: { id } });
    await writeAudit({ session, action: 'content.profile.delete', entityType: 'content_profile', entityId: id, before: { name: profile.businessName }, companyId: profile.companyId, request });
    return ok({ deleted: true });
  } catch (err) {
    return routeError('[api/content-ai/profiles/:id DELETE]', err);
  }
}
