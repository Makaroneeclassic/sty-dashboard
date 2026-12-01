/**
 * POST /api/ai/analyze
 *   { scope: 'videos'|'workforce'|'group'|'business'|'finance', months?, end?, model?, businessSlug? }
 *
 * วิเคราะห์ข้อมูลจริงในระบบด้วย AI แล้วคืนบทสรุป
 *
 * สองตระกูลในปลายทางเดียว: วิดีโอ/กำลังคน คืน Markdown ก้อนเดียว (`analysis`)
 * ส่วนภาพรวมธุรกิจ/สายธุรกิจ/การเงิน คืน JSON มีโครงสร้าง (`insight`) เพราะหน้า
 * /insights จัดกลุ่มข้อเสนอแนะตามหมวดและเรียงตามผลกระทบ — แยก route ไม่ได้ช่วย
 * อะไร เพราะด่านสิทธิ์ การ clamp เดือน และ audit เป็นชุดเดียวกันทั้งหมด
 *
 * ตอบ 422 เมื่อข้อมูลยังไม่พอให้วิเคราะห์ (ไม่ใช่ 500 หรือ 400) — ระบบไม่ได้พัง
 * และผู้ใช้ไม่ได้ส่งอะไรผิด แค่ยังไม่มีอะไรให้ดู หน้าจอจึงแยกสองกรณีนี้ออกจากกันได้
 */

import { authorize, can, scopeOf } from '@/lib/session';
import { analyseVideos, analyseWorkforce } from '@/lib/ai/analysis';
import { analyseGroup, analyseBusiness, analyseFinance } from '@/lib/ai/insights';
import { insightCacheKey, insightDigest, writeInsight } from '@/lib/ai/insight-cache';
import { viewingCompanyId } from '@/lib/company-filter';
import { writeAudit } from '@/lib/audit';
import { normaliseMonthRange } from '@/lib/financial';
import { ok, badRequest, forbidden, fail, readJson, routeError } from '@/lib/json';

const SCOPES = {
  videos: { permission: 'video.manage', run: analyseVideos },
  /**
   * พฤติกรรมการเข้างานและการลา
   *
   * ใช้สิทธิ์ attendance.view ตัวเดียวกับที่ใช้ดูตารางลงเวลา — บทวิเคราะห์นี้พูดถึง
   * คนเป็นรายชื่อ จึงต้องไม่หลุดไปถึงคนที่เปิดตารางลงเวลาของคนอื่นไม่ได้อยู่แล้ว
   * และขอบเขต (บริษัทตัวเอง / ทุกบริษัทในเครือ) ก็ตามสิทธิ์นั้นเช่นกัน
   */
  workforce: { permission: 'attendance.view', run: analyseWorkforce, minScope: 'own' },

  /**
   * ภาพรวมธุรกิจ · สายธุรกิจเดียว · การเงิน (หน้า /insights)
   *
   * ใช้สิทธิ์ payroll.view ตัวเดียวกับหน้า /financial เพราะบทวิเคราะห์อ้างยอด
   * เงินเดือนรวมและกำไรขาดทุนรายนิติบุคคล ใครอ่านได้ก็อนุมานเงินเดือนรวมได้
   *
   * **ไม่ใช้ ai.use เป็นเกณฑ์** ทั้งที่ด่านแรกของ route นี้คือ ai.use — เพราะ
   * ai.use ให้พนักงานระดับ 'self' ถ้าใช้ตัวนั้นเป็นเกณฑ์ พนักงานทุกคนจะอ่านงบ
   * กำไรขาดทุนรวมของทั้งเครือได้ ด่านที่สองคือสิ่งที่กันไว้
   */
  group: { permission: 'payroll.view', run: analyseGroup, minScope: 'own', structured: true },
  business: { permission: 'payroll.view', run: analyseBusiness, minScope: 'own', structured: true },
  finance: { permission: 'payroll.view', run: analyseFinance, minScope: 'own', structured: true },
};

export async function POST(request) {
  const { session, response } = await authorize(request, 'ai.use');
  if (response) return response;

  const body = await readJson(request);
  const scope = SCOPES[body?.scope ?? 'videos'];
  if (!scope) return badRequest('ยังไม่รองรับการวิเคราะห์ชุดข้อมูลนี้');

  // สิทธิ์ดูภาพรวมของโมดูลนั้นต้องมีก่อน — วิเคราะห์คือการอ่านข้อมูลรูปแบบหนึ่ง
  if (!can(session, scope.permission)) return forbidden();

  /**
   * บางชุดข้อมูลต้องเห็น "ทั้งบริษัท" ถึงจะวิเคราะห์ได้ ขอบเขตแค่ 'self' ไม่พอ
   *
   * ถ้าไม่กันตรงนี้ พนักงานที่ดูได้แค่การลงเวลาของตัวเอง (attendance.view = 'self')
   * จะผ่าน can() ไปได้ แล้ว companyScope() จะตีความ 'self' เป็นทั้งบริษัท —
   * ได้บทวิเคราะห์ที่มีชื่อและสถิติการมาสายของเพื่อนร่วมงานทุกคนกลับไป
   */
  if (scope.minScope === 'own' && scopeOf(session, scope.permission) === 'self') {
    return forbidden('ต้องมีสิทธิ์ดูข้อมูลระดับบริษัทจึงจะวิเคราะห์ชุดนี้ได้');
  }

  // ค่าเริ่มต้นของสามมุมมองใหม่คือ 12 เดือน เท่ากับหน้า /financial — 3 เดือนสั้นเกิน
  // กว่าจะเห็นแนวโน้มกำไร ส่วนวิดีโอ/กำลังคนยังใช้ 3 เดือนตามเดิม
  const defaultMonths = scope.structured ? 12 : 3;
  // ช่วงกำหนดเอง: months นับย้อนจาก end ("YYYY-MM") — เฉพาะสามมุมมองของ /insights
  const range = scope.structured
    ? normaliseMonthRange({ months: body?.months ?? defaultMonths, end: body?.end })
    : { months: Math.min(Math.max(Number(body?.months ?? defaultMonths), 1), 24), end: null };
  const { months, end } = range;
  const scopeName = body?.scope ?? 'videos';

  try {
    const result = await scope.run(session, {
      months,
      end,
      model: body?.model,
      businessSlug: body?.businessSlug,
    });

    // สายธุรกิจที่ไม่มีอยู่ = คำขอผิด ไม่ใช่ข้อมูลไม่พอ และไม่ใช่ระบบพัง
    if (result.badRequest) return badRequest(result.badRequest);

    if (result.error) {
      // ข้อมูลไม่พอ กับ เรียกโมเดลไม่สำเร็จ ต่างกัน — อย่างแรกไม่ต้องให้ลองใหม่
      const notEnoughData = result.error.startsWith('ยังไม่มีข้อมูล');
      return fail(result.error, notEnoughData ? 422 : 502);
    }

    await writeAudit({
      session,
      action: 'ai.analyze',
      entityType: 'ai_analysis',
      after: { scope: scopeName, months, end, model: result.model, businessSlug: body?.businessSlug ?? null },
      request,
    });

    const generatedAt = new Date().toISOString();

    // มุมมองเดิมคืน Markdown ตามเดิม ไม่เปลี่ยนสัญญากับหน้าจอที่ใช้อยู่
    if (!scope.structured) {
      return ok({ analysis: result.analysis, stats: result.stats, model: result.model, generatedAt });
    }

    /**
     * เก็บผลไว้ให้หน้าแสดงได้ทันทีตอนเปิดครั้งถัดไปโดยไม่เรียกโมเดลซ้ำ
     *
     * ขอบเขตที่ใช้เป็นคีย์ต้องเป็นตัวเดียวกับที่ gather ใช้จริง จึงอ่านจาก
     * viewingCompanyId ด้วยสิทธิ์เดียวกัน ไม่ใช่ session.companyId ที่อาจต่างกัน
     * เมื่อผู้บริหารเลือกดูบริษัทอื่นบนแถบบนสุด
     *
     * writeInsight กลืน error เอง — เก็บไม่สำเร็จไม่ใช่เหตุให้ทิ้งคำตอบที่จ่าย
     * ค่าเรียกโมเดลไปแล้ว
     */
    const companyId = await viewingCompanyId(session, scope.permission);
    const inputDigest = insightDigest(result.report);

    await writeInsight({
      cacheKey: insightCacheKey({
        scope: scopeName,
        companyId,
        months,
        end,
        businessSlug: body?.businessSlug,
      }),
      scope: scopeName,
      companyId,
      userId: session.sub ?? null, // claim ของ JWT ชื่อ sub ไม่ใช่ userId (ดู lib/audit.js:33)
      params: { months, end, businessSlug: body?.businessSlug ?? null },
      result: result.insight,
      model: result.model,
      inputDigest,
    });

    return ok({
      insight: result.insight,
      model: result.model,
      generatedAt,
      inputDigest,
      usage: result.usage ?? null,
    });
  } catch (err) {
    return routeError('[api/ai/analyze POST]', err);
  }
}

export const maxDuration = 120;
