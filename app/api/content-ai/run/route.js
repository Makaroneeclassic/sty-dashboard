/**
 * POST /api/content-ai/run { profileId } — สร้างคอนเทนต์ทันที
 *
 * เข้าคิวก่อน (ลำดับความสำคัญสูงกว่ารอบอัตโนมัติ) แล้วตอบกลับทันทีพร้อมลำดับคิว — งานจริงทำใน
 * after() หลังตอบ หน้ารายงานรีเฟรชสถานะเองจนเสร็จ · กดซ้ำระหว่างรอ = ได้งานเดิม ไม่เข้าคิวซ้ำ
 */
import { after } from 'next/server';
import { prisma } from '@/lib/db';
import { authorize, ownsCompany } from '@/lib/session';
import { writeAudit } from '@/lib/audit';
import { drain, enqueue, queuePosition } from '@/lib/content-queue';
import { ok, badRequest, forbidden, notFound, readJson, routeError } from '@/lib/json';

export const maxDuration = 900;

export async function POST(request) {
  const { session, response } = await authorize(request, 'content.ai');
  if (response) return response;
  const body = (await readJson(request)) ?? {};
  try {
    const profile = body.profileId ? await prisma.contentProfile.findUnique({ where: { id: String(body.profileId) }, select: { id: true, companyId: true } }) : null;
    if (!profile) return notFound('ไม่พบหัวข้อนี้');
    if (!ownsCompany(session, profile.companyId, 'content.ai')) return forbidden();

    const res = await enqueue({ profileId: profile.id, trigger: 'manual', userId: session.sub });
    if (res.error) return badRequest(res.error);
    if (!res.existing) {
      await writeAudit({ session, action: 'content.report.queue', entityType: 'content_report', entityId: res.report.id, companyId: profile.companyId, request });
    }
    // ทำงานในคิวต่อหลังตอบกลับ — ถ้ามีตัวทำงานอื่นถืออยู่ ตัวนั้นจะหยิบงานนี้ต่อเอง
    after(() => drain({ budgetMs: 10 * 60_000 }).catch((err) => console.error('[content-ai/run] drain', err)));
    return ok({ report: { id: res.report.id, status: res.report.status }, existing: res.existing, position: await queuePosition(res.report) });
  } catch (err) {
    return routeError('[api/content-ai/run POST]', err);
  }
}
