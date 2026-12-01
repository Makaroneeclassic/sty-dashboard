import { prisma } from '@/lib/db';
import { getSession, companyScope } from '@/lib/session';
import { applyCompanyView } from '@/lib/company-filter';
import { can } from '@/lib/rbac';
import { canDeleteRecords } from '@/lib/record-delete';
import { PageHeader, Card, EmptyState } from '@/components/ui';
import ExportButton from '@/components/ExportButton';
import CateringWorkspace from './CateringWorkspace';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'หม้อโปรด' };

/**
 * โมดูลหม้อโปรด — ข้อมูลอยู่ใน cloud db เดียวกับระบบหลังบ้านแล้ว
 *
 * ฟังก์ชันทั้งหมดถูกยกมาจากระบบเดิม (backend-catering): กระดานครัวตามสถานะ
 * การเปลี่ยนสถานะที่คุมด้วยตาราง transition · FEFO · ต้นทุน snapshot ณ เวลาที่ใช้ ·
 * ตัดของเสีย · ปรับยอด · รับชำระเงิน · ปิดงานคิดกำไรจริง
 */
export default async function CateringPage() {
  const session = await getSession();
  // ขอบเขตบริษัทเคารพตัวเลือกบนแถบบนสุด — เลือก "เฉพาะบริษัท ก" แล้วหน้านี้แคบตาม
  const scope = await applyCompanyView(session, 'catering.view', companyScope(session, 'catering.view'));
  const canDelete = await canDeleteRecords(session);

  // ต้องมีสถานะออเดอร์ก่อน ไม่งั้นสร้างหรือเปลี่ยนสถานะออเดอร์ไม่ได้เลย
  const statusCount = await prisma.ctrOrderStatus.count({ where: scope });

  if (statusCount === 0) {
    return (
      <div>
        <PageHeader
          title="หม้อโปรด (ขายอาหารปิ่นโตออนไลน์)"
          description="ยังไม่ได้ตั้งค่าโมดูล"
        />
        <Card>
          <EmptyState
            icon="UtensilsCrossed"
            title="ยังไม่ได้ตั้งค่าโมดูลหม้อโปรด"
            description="ต้องสร้างสถานะออเดอร์และกติกาการเปลี่ยนสถานะก่อนเริ่มใช้งาน"
          />
          <div className="rounded-lg bg-[var(--color-surface-muted)] px-4 py-3 mt-3 text-sm">
            <p className="font-semibold mb-1.5">วิธีตั้งค่า</p>
            <ol className="space-y-1 text-[var(--color-ink-soft)]" style={{ listStyle: 'decimal', paddingInlineStart: '1.25rem' }}>
              <li>
                <code>npm run seed:catering</code> — สร้างสถานะ 9 สถานะและกติกาเปลี่ยนสถานะ 24 เส้นทาง
                (เติม <code>-- --demo</code> เพื่อใส่วัตถุดิบและเมนูตัวอย่างด้วย)
              </li>
              <li>
                <code>npm run import:catering</code> — นำเข้าข้อมูลจริงจากระบบเดิม
                (ต้องเปิดสิทธิ์อ่านฐานข้อมูล <code>catering</code> ก่อน)
              </li>
            </ol>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title="หม้อโปรด (ขายอาหารปิ่นโตออนไลน์)"
        description="กระดานครัว ออเดอร์ และคลังวัตถุดิบ — ตัดสต๊อกแบบ FEFO พร้อมบันทึกต้นทุน ณ เวลาที่ใช้"
        actions={<ExportButton type="catering-orders" label="ดาวน์โหลดออเดอร์ (Excel)" />}
      />
      <CateringWorkspace
        canManage={can(session, 'catering.manage')}
        canDelete={canDelete}
        /* แก้ทะเบียนวัตถุดิบเป็นของ owner คนเดียว — ฝั่ง API ก็ตรวจซ้ำอีกชั้น */
        isOwner={session.role === 'owner'}
      />
    </div>
  );
}
