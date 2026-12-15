import { prisma } from '@/lib/db';
import { getSession, crossCompany } from '@/lib/session';
import { viewingCompanyId } from '@/lib/company-filter';
import { serialise, isUuid } from '@/lib/json';
import { formatBaht } from '@/lib/thai';
import { PageHeader } from '@/components/ui';
import Link from 'next/link';
import { SALES_FORM_DOC_TYPES, POS_ONLY_MESSAGE } from '@/lib/pos';
import { SALES_DOC_TYPES } from '@/lib/tax';
import SalesForm from './SalesForm';
import { listBankAccounts } from '@/lib/company-banks';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'สร้างเอกสารขาย' };

export default async function NewSalesDocPage({ searchParams }) {
  const session = await getSession();
  const sp = await searchParams;
  // ใครที่ถือสิทธิ์ "ออกเอกสารขาย" ขอบเขตทุกบริษัท เลือกออกในนามบริษัทไหนก็ได้
  // — คนอื่นได้เฉพาะบริษัทตัวเอง (กติกาเดียวกับที่ POST /api/sales ใช้)
  const canPickCompany = crossCompany(session, 'sales.create');

  /**
   * ขอชนิดเอกสารที่ร้านนี้ต้องออกที่ POS (ลิงก์เก่า · พิมพ์ URL เอง · บุ๊กมาร์ก)
   * ไม่เปิดฟอร์มให้กรอกแล้วค่อยโดนปฏิเสธตอนบันทึก — บอกตั้งแต่แรกและพาไปทางที่ถูก
   */
  const askedType = sp?.type ?? 'quotation';
  if (SALES_FORM_DOC_TYPES && !SALES_FORM_DOC_TYPES.includes(askedType)) {
    const label = SALES_DOC_TYPES[askedType]?.labelTh ?? 'บิลขาย';
    return (
      <div className="max-w-2xl">
        <PageHeader title={`ออก${label}`} />
        <div className="card">
          <div className="card-body space-y-4">
            <p className="text-sm leading-relaxed">
              {POS_ONLY_MESSAGE} — ขายและออกบิลที่หน้าขายหน้าร้าน ยิงบาร์โค้ดหรือค้นสินค้า แล้วเลือกชนิดบิล
              (ใบเสร็จ · ใบกำกับภาษี · ขายเชื่อ) ได้ในหน้าเดียว พิมพ์ได้ทั้งสลิปและ A4
            </p>
            <p className="text-sm text-[var(--color-ink-muted)]">
              ถ้าต้องเสนอราคาให้ลูกค้าก่อน ให้ทำใบเสนอราคา แล้วกด &ldquo;เปิดบิลใน POS&rdquo; เมื่อลูกค้าตกลง รายการจะโหลดเข้า POS ให้เอง
            </p>
            <div className="flex flex-wrap gap-2">
              <Link href="/pos" className="btn btn-primary">ไปหน้าขายหน้าร้าน (POS)</Link>
              <Link href="/sales/new?type=quotation" className="btn btn-ghost border border-[var(--color-line)]">ทำใบเสนอราคาแทน</Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const companies = await prisma.company.findMany({
    where: canPickCompany ? { isActive: true } : { id: session.companyId },
    orderBy: { code: 'asc' },
  });

  /**
   * ตั้งต้นเป็นบริษัทที่เลือกไว้บนแถบบนสุด — บริษัทที่ออกเอกสารเป็นตัวกำหนดว่าใบนี้
   * เป็นใบกำกับภาษี (จด VAT) หรือใบเสร็จธรรมดา และกินเลขที่เอกสารของชุดไหน
   * ออกผิดนิติบุคคลแล้วแก้ย้อนหลังไม่ได้ จึงต้องเดาตามสิ่งที่ผู้ใช้กำลังดูอยู่
   */
  const viewingId = await viewingCompanyId(session, 'sales.create');
  const prefill = await filmPrefill(sp?.filmEstimate, companies);
  const defaultCompanyId =
    prefill?.companyId ?? (companies.some((c) => c.id === viewingId) ? viewingId : session.companyId);

  return (
    <div className="max-w-6xl">
      <PageHeader
        title={SALES_FORM_DOC_TYPES ? (askedType === 'invoice' ? 'สร้างใบแจ้งหนี้' : 'สร้างใบเสนอราคา') : 'สร้างเอกสารขาย'}
        description="เลือกบริษัทที่ออกเอกสาร ระบบจะเติมหัวบริษัท เลขผู้เสียภาษี ที่อยู่ เงื่อนไข และการตั้งค่า VAT ให้อัตโนมัติ"
      />
      <SalesForm
        companies={serialise(await withBankAccounts(companies))}
        defaultCompanyId={defaultCompanyId}
        defaultType={askedType}
        prefill={prefill ? serialise(prefill) : null}
      />
    </div>
  );
}

/**
 * เติมฟอร์มจากใบประเมินของเครื่องคำนวณฟิล์ม (/film) — ลูกค้า รายการ เซล และสายธุรกิจ
 *
 * ใบประเมินที่ออกใบเสนอราคาไปแล้วไม่เติมซ้ำ (กดย้อนกลับแล้วกดออกอีกรอบจะได้ฟอร์มเปล่า
 * ดีกว่าได้ใบเสนอราคาสองใบของงานเดียว) · ต้องเป็นบริษัทที่ผู้ใช้ออกเอกสารได้
 */
async function filmPrefill(estimateId, companies) {
  if (!estimateId || !isUuid(estimateId)) return null;
  const est = await prisma.filmEstimate.findUnique({ where: { id: estimateId } });
  if (!est || est.documentId || !companies.some((c) => c.id === est.companyId)) return null;

  const sqft = Number(est.sqft);
  const extras = [
    `พื้นที่ติดตั้ง ${sqft.toLocaleString('th-TH')} ตร.ฟ.`,
    Number(est.removalSqft) > 0 ? `ลอกฟิล์มเก่า ${Number(est.removalSqft).toLocaleString('th-TH')} ตร.ฟ.` : null,
    Number(est.scaffoldSqft) > 0 ? `งานที่สูง/นั่งร้าน ${Number(est.scaffoldSqft).toLocaleString('th-TH')} ตร.ฟ.` : null,
    'รวมค่าแรงช่างและค่าเดินทาง',
  ].filter(Boolean);
  const margin = Number(est.offeredPrice) > 0 ? ((Number(est.offeredPrice) - Number(est.netCost)) / Number(est.offeredPrice)) * 100 : 0;

  return {
    companyId: est.companyId,
    form: {
      customerName: est.customerName,
      businessLine: 'film',
      notes: est.note ?? '',
      internalNotes: `จากเครื่องคำนวณฟิล์ม · ต้นทุนสุทธิ ${formatBaht(est.netCost)} · ราคาแนะนำ ${formatBaht(est.suggestedPrice)} · margin ก่อนค่าคอม ${margin.toFixed(1)}%`,
    },
    items: [
      {
        name: `ติดตั้งฟิล์มกรองแสง ${est.productName}`,
        description: extras.join(' · '),
        quantity: 1,
        unitLabel: 'งาน',
        unitPrice: Number(est.offeredPrice),
        discountAmount: 0,
        isVatExempt: false,
      },
    ],
    extra: { filmEstimateId: est.id, salesAgentId: est.salesAgentId },
  };
}

/** แนบบัญชีรับโอนที่ใช้งานอยู่ของแต่ละบริษัท — ให้ฟอร์มเลือกได้ว่าใบนี้ให้โอนเข้าบัญชีไหน */
async function withBankAccounts(companies) {
  return Promise.all(
    companies.map(async (c) => ({
      ...c,
      bankAccounts: (await listBankAccounts(c.id)).filter((a) => a.isActive),
    }))
  );
}
