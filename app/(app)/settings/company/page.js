import { prisma } from '@/lib/db';
import { getSession, crossCompany } from '@/lib/session';
import { can } from '@/lib/rbac';
import { viewingCompanyId } from '@/lib/company-filter';
import { serialise } from '@/lib/json';
import { PageHeader } from '@/components/ui';
import CompanySettings from './CompanySettings';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'ข้อมูลบริษัท + VAT' };

export default async function CompanySettingsPage({ searchParams }) {
  const session = await getSession();
  const sp = await searchParams;
  // ถาม rbac ว่าสิทธิ์นี้ข้ามบริษัทได้ไหม ไม่เช็ค role ตรง ๆ — ตารางสิทธิ์เปลี่ยนได้
  // และหน้านี้ไม่ควรเป็นที่เดียวในระบบที่ยังตัดสินจากชื่อตำแหน่ง
  const canSeeAll = crossCompany(session, 'company.profile.view');

  const companies = await prisma.company.findMany({
    where: canSeeAll ? {} : { id: session.companyId },
    orderBy: { code: 'asc' },
  });

  /**
   * ?company= ชนะ แล้วถอยมาที่บริษัทที่เลือกไว้บนแถบบนสุด — ผู้บริหารที่กำลังดูตัวเลข
   * ของบริษัทหนึ่งอยู่แล้วเปิดหน้านี้ ย่อมหมายถึงบริษัทนั้น ไม่ใช่บริษัทรหัสแรกในรายการ
   * (ข้อมูลหน้านี้ไปโผล่บนหัวใบกำกับภาษี แก้ผิดบริษัทจึงไม่ใช่เรื่องเล็ก)
   */
  const viewingId = await viewingCompanyId(session, 'company.profile.view');
  const selected =
    companies.find((c) => c.id === sp?.company) ??
    companies.find((c) => c.id === viewingId) ??
    companies[0];

  return (
    <div className="max-w-5xl">
      <PageHeader
        title="ข้อมูลบริษัท + VAT"
        description="ข้อมูลในหน้านี้จะถูกเติมลงหัวใบเสนอราคาและใบกำกับภาษีโดยอัตโนมัติ และกำหนดว่าบริษัทนี้มี VAT หรือไม่"
      />
      {/* แผนกอยู่หน้าเดียวกับข้อมูลบริษัท เพราะเป็นการตั้งค่าโครงสร้างองค์กรเหมือนกัน
          และเป็นสิ่งที่ต้องมีก่อนจึงจะเพิ่มพนักงานคนแรกได้ครบ — แต่แยกเป็นแถบของตัวเอง
          ไม่งั้นมันจะโผล่ต่อท้ายทุกแถบรวมถึงแถบภาษีที่ไม่เกี่ยวกันเลย */}
      <CompanySettings
        companies={serialise(companies)}
        selectedId={selected?.id}
        companyId={selected?.id}
        canEdit={can(session, 'company.profile.edit')}
      />
    </div>
  );
}
