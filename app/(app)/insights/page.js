import { getSession } from '@/lib/session';
import { currentCompanyView, viewingCompanyIds, viewingCompanyId } from '@/lib/company-filter';
import { financialOverview, normaliseMonthRange, monthKeyToDate, monthRange } from '@/lib/financial';
import { businessFinancials, businessLineTrend } from '@/lib/business/summary';
import { listBusinessLines } from '@/lib/business/registry';
import { insightCacheKey, insightDigest, readInsight } from '@/lib/ai/insight-cache';
import {
  formatGroupInsight,
  formatBusinessInsight,
  formatFinanceInsight,
} from '@/lib/ai/insight-report';
import { serialise } from '@/lib/json';
import { PageHeader } from '@/components/ui';
import InsightsWorkspace from './InsightsWorkspace';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'วิเคราะห์ธุรกิจ' };

const MODES = ['group', 'business', 'finance'];

/**
 * หน้าวิเคราะห์ธุรกิจด้วย AI
 *
 * **ไม่เรียกโมเดลตอนเปิดหน้า** — โหลดแค่ตัวเลขจากฐานข้อมูลกับผลวิเคราะห์ครั้งล่าสุด
 * ที่เก็บไว้ การเปิดหน้านี้จึงไม่มีค่าใช้จ่ายกับผู้ให้บริการ และไม่ทำให้หน้าช้าเพราะ
 * ต้องรอโมเดลหลายวินาที ผู้ใช้กดปุ่มเมื่อต้องการผลใหม่
 *
 * มุมมองและช่วงเดือนอยู่ใน URL ไม่ใช่ใน state ของคอมโพเนนต์ — การสลับแท็บจึงดึง
 * ทั้งตัวเลขและผลวิเคราะห์ที่เก็บไว้ของมุมมองนั้นมาจากเซิร์ฟเวอร์พร้อมกัน ไม่ต้องมี
 * API ชุดที่สองที่คำนวณตัวเลขชุดเดียวกันซ้ำ และลิงก์ที่ส่งต่อกันเปิดได้มุมมองเดิม
 *
 * ขอบเขตบริษัทมาจากตัวเลือกบนแถบบนสุดด้วยสิทธิ์ payroll.view ตัวเดียวกับหน้า
 * /financial — ตัวเลขบนหน้านี้จึงตรงกับหน้านั้นเสมอเมื่อเลือกช่วงเดือนเท่ากัน
 */
export default async function InsightsPage({ searchParams }) {
  const sp = await searchParams;
  const session = await getSession();

  const mode = MODES.includes(sp?.mode) ? sp.mode : 'group';
  // ช่วงเดือน: ?months=N นับย้อนจาก ?end=YYYY-MM (ไม่ส่ง end = ถึงเดือนนี้)
  const { months, end } = normaliseMonthRange({ months: sp?.months, end: sp?.end });

  const view = await currentCompanyView(session, 'payroll.view');
  const companyIds = await viewingCompanyIds(session, 'payroll.view', undefined);
  const companyId = await viewingCompanyId(session, 'payroll.view');

  const anchor = monthKeyToDate(end) ?? new Date();
  const from = new Date(anchor.getFullYear(), anchor.getMonth() - (months - 1), 1);
  const to = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0, 23, 59, 59);

  const [financial, business, lines] = await Promise.all([
    financialOverview(view.where, {
      months,
      end,
      byCompany: view.companies.length > 1 && !view.companyId,
    }),
    businessFinancials({ companyIds, from, to }),
    listBusinessLines(companyIds),
  ]);

  /**
   * สายธุรกิจที่เลือก — ตรวจกับรายการจริงเสมอ ค่ามั่วใน URL ต้องถอยมาเป็นสายแรก
   * ไม่ใช่ทำให้หน้าพังหรือแสดงตารางว่างโดยไม่บอกว่าทำไม
   */
  const slug = lines.some((l) => l.slug === sp?.slug) ? sp.slug : (lines[0]?.slug ?? null);

  // มุมมองธุรกิจแยก: ตัวเลขรายเดือนของสายนี้สายเดียว — ชุดเดียวกับที่ส่งให้ AI
  const selectedLine = lines.find((l) => l.slug === slug) ?? null;
  const lineTrend =
    mode === 'business' && selectedLine
      ? await businessLineTrend({ line: selectedLine, companyIds, periods: monthRange(months, anchor) })
      : [];

  const cached = await readInsight(
    insightCacheKey({
      scope: mode,
      companyId,
      months,
      end,
      businessSlug: mode === 'business' ? slug : null,
    })
  );

  /**
   * ลายนิ้วมือของตัวเลขชุดปัจจุบัน — เทียบกับที่เก็บไว้เพื่อบอกว่าผลเก่ายังตรงไหม
   *
   * ประกอบ prompt ชุดเดียวกับที่จะส่งโมเดลแล้ว hash — เป็นฟังก์ชันบริสุทธิ์ ไม่มี
   * การ query เพิ่มและไม่เรียกโมเดล ตัวเลขเปลี่ยนแม้บาทเดียว hash ก็เปลี่ยน
   *
   * ทำแบบนี้เพราะ "แสดงผลเก่าเฉย ๆ เหมือนยังใช้ได้" คือการโกหกผู้อ่าน — ผู้บริหาร
   * ที่อ่านคำแนะนำจากตัวเลขเดือนก่อนแล้วคิดว่าเป็นของวันนี้ตัดสินใจผิดได้
   */
  const currentDigest = cached ? insightDigest(currentReport({ mode, view, months, financial, business, lines, slug, lineTrend })) : null;

  return (
    <div className="space-y-5">
      <PageHeader
        title="วิเคราะห์ธุรกิจ"
        description="ภาพรวมเครือ · สายธุรกิจแยก · การเงิน — ตัวเลขจากระบบจริง ให้ AI ช่วยตีความและเสนอสิ่งที่ควรทำต่อ"
      />
      <InsightsWorkspace
        data={serialise({
          mode,
          months,
          end,
          slug,
          financial,
          business,
          lineTrend,
          companyCount: view.companies.length,
          companyName: view.companies.find((c) => c.id === view.companyId)?.name ?? null,
          lines: lines.map((l) => ({ slug: l.slug, name: l.name, colorHex: l.colorHex })),
          cached: cached
            ? {
                insight: cached.result,
                model: cached.model,
                generatedAt: cached.generatedAt,
                stale: currentDigest != null && currentDigest !== cached.inputDigest,
              }
            : null,
        })}
      />
    </div>
  );
}

/**
 * prompt ของมุมมองปัจจุบัน — ใช้หา digest เท่านั้น ไม่ได้ส่งให้โมเดลจากที่นี่
 *
 * ต้องประกอบด้วย formatter ตัวเดียวกับที่ route ใช้ ไม่ใช่ hash ตัวเลขเองแยกชุด
 * — ไม่อย่างนั้น digest สองฝั่งจะไม่ตรงกันตลอดและหน้าจะขึ้นคำเตือนว่าข้อมูล
 * เปลี่ยนทุกครั้งที่เปิด ซึ่งทำให้คำเตือนนั้นไร้ความหมาย
 */
function currentReport({ mode, view, months, financial, business, lines, slug, lineTrend }) {
  if (mode === 'finance') return formatFinanceInsight({ view, months, financial });

  if (mode === 'business') {
    const line = lines.find((l) => l.slug === slug);
    const row = business.rows.find((r) => r.slug === slug);
    if (!line || !row) return '';
    return formatBusinessInsight({ view, months, line, row, business, financial, lines, lineTrend });
  }

  return formatGroupInsight({ view, months, financial, business, lines });
}
