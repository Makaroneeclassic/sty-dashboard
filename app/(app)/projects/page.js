import Link from 'next/link';
import { prisma } from '@/lib/db';
import { getSession, companyScope } from '@/lib/session';
import { applyCompanyView } from '@/lib/company-filter';
import { can } from '@/lib/rbac';
import { PROJECT_STATUS, SERVICE_TYPE, summariseProject, splitByOwnership, daysUntilDue } from '@/lib/project';
import { PageHeader, Card, Stat, StatusBadge, EmptyState } from '@/components/ui';
import DeleteRecordButton from '@/components/DeleteRecordButton';
import { canDeleteRecords } from '@/lib/record-delete';
import { formatBaht, formatDateTh, formatCompact } from '@/lib/thai';
import ProjectCreate from './ProjectCreate';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'เอเจนซี่การตลาด' };

export default async function ProjectsPage() {
  const session = await getSession();
  const canDelete = await canDeleteRecords(session);
  const canManage = can(session, 'project.manage');

  const projects = await prisma.marketingProject.findMany({
    where: await applyCompanyView(session, 'project.view', companyScope(session, 'project.view')),
    include: {
      videos: {
        where: { deletedAt: null },
        select: { id: true, performances: { select: { views: true, score: true } } },
      },
    },
    orderBy: [{ status: 'asc' }, { dueDate: 'asc' }],
  });

  const active = projects.filter((p) => p.status === 'active');
  const totalBudget = active.reduce((s, p) => s + Number(p.budget ?? 0), 0);
  const totalViews = projects.reduce((s, p) => s + summariseProject(p).views, 0);
  const overdue = active.filter((p) => {
    const d = daysUntilDue(p.dueDate);
    return d != null && d < 0;
  });
  const split = splitByOwnership(projects);

  return (
    <div className="space-y-5">
      <PageHeader
        title="เอเจนซี่การตลาด"
        description="โครงการของลูกค้า พร้อมผลงานวิดีโอที่ผูกกับแต่ละโครงการ"
        actions={canManage ? <ProjectCreate /> : null}
      />

      {/* ---- งานลูกค้า vs งานของแบรนด์ตัวเอง ----
           แยกกันเพราะงบของงานลูกค้าคือรายได้ ส่วนงบของงานภายในคือค่าใช้จ่าย
           การรวมเป็นตัวเลขเดียวทำให้ทั้งสองตัวเลขผิดพร้อมกัน */}
      {split.internal.count > 0 ? (
        <div className="grid gap-4 md:grid-cols-2">
          <OwnershipCard
            title="งานของลูกค้า"
            hint="งบที่ลูกค้าจ่าย — เป็นรายได้ของเอเจนซี่"
            data={split.client}
            tone="brand"
          />
          <OwnershipCard
            title="งานการตลาดของบริษัทเราเอง"
            hint="งบที่ลงกับแบรนด์ตัวเอง — เป็นค่าใช้จ่าย ไม่ใช่รายได้"
            data={split.internal}
            tone="neutral"
          />
        </div>
      ) : null}

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <Stat label="โครงการที่กำลังทำ" value={active.length} icon="Megaphone" tone="brand" />
        <Stat
          label="งบประมาณรวม"
          value={formatBaht(totalBudget, { decimals: 0 })}
          sub="เฉพาะที่กำลังทำ"
          icon="Coins"
        />
        <Stat label="ยอดวิวรวมทุกโครงการ" value={formatCompact(totalViews)} icon="Eye" tone="ok" />
        <Stat
          label="เลยกำหนดส่ง"
          value={overdue.length}
          sub={overdue.length > 0 ? 'ต้องตามงาน' : 'ตามแผน'}
          icon="TriangleAlert"
          tone={overdue.length > 0 ? 'danger' : 'ok'}
        />
      </div>

      {projects.length === 0 ? (
        <Card>
          <EmptyState
            icon="Megaphone"
            title="ยังไม่มีโครงการ"
            description={canManage ? 'กดปุ่ม สร้างโครงการ ด้านบนเพื่อเริ่ม' : undefined}
          />
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {projects.map((p) => {
            const s = summariseProject(p);
            const left = daysUntilDue(p.dueDate);
            const status = PROJECT_STATUS[p.status] ?? { label: p.status, tone: 'draft' };

            return (
              <Card
                key={p.id}
                title={p.name}
                action={
                  <span className="flex items-center gap-1">
                    <StatusBadge status={status.tone} label={status.label} />
                    {canDelete ? (
                      <DeleteRecordButton type="marketing_project" id={p.id} name={p.name} />
                    ) : null}
                  </span>
                }
              >
                <p className="text-sm text-[var(--color-ink-soft)]">
                  {/* งานภายในไม่มีลูกค้าจ่ายเงิน — ติดป้ายไว้ให้คนอ่านรายงานไม่เอางบไปนับเป็นยอดขาย */}
                  {p.isInternal ? <span className="badge badge-neutral me-2">งานภายใน</span> : null}
                  ลูกค้า: {p.clientName}
                  {p.serviceType ? (
                    <span className="badge badge-neutral ml-2">
                      {SERVICE_TYPE[p.serviceType]?.label ?? p.serviceType}
                    </span>
                  ) : null}
                </p>

                <dl className="grid grid-cols-2 gap-3 mt-3 text-sm">
                  <Cell label="งบประมาณ" value={p.budget ? formatBaht(p.budget, { decimals: 0 }) : '-'} />
                  <Cell
                    label="กำหนดส่ง"
                    value={
                      p.dueDate ? (
                        <>
                          {formatDateTh(p.dueDate)}
                          {left != null && p.status === 'active' ? (
                            <span
                              className={`block text-xs ${
                                left < 0
                                  ? 'text-[var(--color-danger)] font-semibold'
                                  : left <= 7
                                    ? 'text-[var(--color-warn)]'
                                    : 'text-[var(--color-ink-muted)]'
                              }`}
                            >
                              {left < 0 ? `เลยมา ${Math.abs(left)} วัน` : `เหลือ ${left} วัน`}
                            </span>
                          ) : null}
                        </>
                      ) : (
                        '-'
                      )
                    }
                  />
                  <Cell label="คลิปในโครงการ" value={`${s.videoCount} คลิป · ${s.postCount} โพสต์`} />
                  <Cell label="ยอดวิวรวม" value={formatCompact(s.views)} />
                  {s.costPerView != null ? (
                    <Cell
                      label="ต้นทุนต่อวิว"
                      value={`${s.costPerView.toFixed(3)} บาท`}
                    />
                  ) : null}
                  {s.avgScore != null ? (
                    <Cell label="คะแนนเฉลี่ย" value={`${s.avgScore} / 10`} />
                  ) : null}
                </dl>

                <Link
                  href="/videos"
                  className="mt-3 inline-block text-xs text-[var(--color-brand)] font-medium"
                >
                  ดูคลิปทั้งหมด →
                </Link>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** สรุปหนึ่งกอง (งานลูกค้า / งานภายใน) — ตัวเลขชุดเดียวกันเทียบกันได้ตรง ๆ */
function OwnershipCard({ title, hint, data, tone }) {
  return (
    <Card title={title}>
      <p className="text-xs text-[var(--color-ink-muted)] -mt-1 mb-3">{hint}</p>
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <Cell label="จำนวนโครงการ" value={`${data.count} (กำลังทำ ${data.active})`} />
        <Cell
          label={tone === 'brand' ? 'งบรวม (รายได้)' : 'งบรวม (ค่าใช้จ่าย)'}
          value={formatBaht(data.budget, { decimals: 0 })}
        />
        <Cell label="คลิป / โพสต์" value={`${data.videos} · ${data.posts}`} />
        <Cell label="ยอดวิวรวม" value={formatCompact(data.views)} />
        <Cell
          label="ต้นทุนต่อวิว"
          value={data.costPerView != null ? `${data.costPerView.toFixed(3)} บาท` : '-'}
        />
      </dl>
    </Card>
  );
}

function Cell({ label, value }) {
  return (
    <div>
      <dt className="text-xs text-[var(--color-ink-muted)]">{label}</dt>
      <dd className="tnum">{value}</dd>
    </div>
  );
}
