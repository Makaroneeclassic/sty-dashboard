import { prisma } from '@/lib/db';
import { getSession, companyScope } from '@/lib/session';
import { applyCompanyView } from '@/lib/company-filter';
import { PageHeader, Card, EmptyState } from '@/components/ui';
import { formatDateTimeTh } from '@/lib/thai';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'บันทึกการใช้งาน' };

const ACTION_TONE = (action) => {
  if (action.includes('failed') || action.includes('reuse') || action.includes('delete')) return 'badge-danger';
  if (action.includes('approve') || action.includes('success')) return 'badge-ok';
  if (action.includes('create') || action.includes('upload')) return 'badge-brand';
  return 'badge-neutral';
};

const PER_PAGE = 50;

/** "2026-09-02" -> Date ที่ต้นวันตามเวลาเครื่อง คืน null ถ้ารูปแบบไม่ถูก */
function startOfDay(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) return null;
  const d = new Date(`${value}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** ปลายวัน — ใช้กับช่อง "ถึงวันที่" เพื่อให้รวมรายการของวันนั้นทั้งวัน */
function endOfDay(value) {
  const d = startOfDay(value);
  if (!d) return null;
  d.setHours(23, 59, 59, 999);
  return d;
}

export default async function AuditPage({ searchParams }) {
  const session = await getSession();
  const params = await searchParams;

  const from = startOfDay(params?.from);
  const to = endOfDay(params?.to);
  const who = (params?.who ?? '').trim();
  const page = Math.max(1, Number(params?.page) || 1);

  /**
   * ค้นด้วยชื่อ–นามสกุล
   *
   * ค้นทั้งชื่อในบัญชีผู้ใช้ (User.fullName) ชื่อ–นามสกุล–ชื่อเล่นในทะเบียนพนักงาน
   * และอีเมลที่ประทับไว้บนแถว — คนที่มาตรวจย้อนหลังจำได้แค่ "ชื่ออะไรสักอย่าง"
   * ไม่ได้จำว่าชื่อนั้นถูกเก็บไว้ในคอลัมน์ไหน
   *
   * actorEmail สำคัญเป็นพิเศษเพราะเป็นชิ้นเดียวที่เหลือเมื่อบัญชีผู้ใช้ถูกลบไปแล้ว
   */
  const whoFilter = who
    ? {
        OR: [
          { user: { fullName: { contains: who, mode: 'insensitive' } } },
          { user: { employee: { firstName: { contains: who, mode: 'insensitive' } } } },
          { user: { employee: { lastName: { contains: who, mode: 'insensitive' } } } },
          { user: { employee: { nickname: { contains: who, mode: 'insensitive' } } } },
          { actorEmail: { contains: who, mode: 'insensitive' } },
        ],
      }
    : {};

  const timeFilter =
    from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {};

  const where = {
    ...(await applyCompanyView(session, 'audit.view', companyScope(session, 'audit.view'))),
    ...whoFilter,
    ...timeFilter,
  };

  // นับทั้งหมดควบคู่ไปกับการดึงหน้าปัจจุบัน — ต้องรู้จำนวนหน้าถึงจะวาดแถบเลื่อนหน้าได้
  const [logs, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      include: {
        user: {
          select: {
            fullName: true,
            role: true,
            employee: { select: { firstName: true, lastName: true, nickname: true, employeeCode: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * PER_PAGE,
      take: PER_PAGE,
    }),
    prisma.auditLog.count({ where }),
  ]);

  const pageCount = Math.max(1, Math.ceil(total / PER_PAGE));
  const filtered = Boolean(who || from || to);

  return (
    <div>
      <PageHeader
        title="บันทึกการใช้งาน (Audit Log)"
        description="ทุกการกระทำที่เปลี่ยนแปลงข้อมูลถูกบันทึกไว้พร้อมผู้ทำ IP และค่าก่อน/หลัง"
      />

      <AuditFilters from={params?.from ?? ''} to={params?.to ?? ''} who={who} filtered={filtered} />

      <Card bodyClass="">
        {logs.length === 0 ? (
          <EmptyState
            icon="ScrollText"
            title={filtered ? 'ไม่พบบันทึกที่ตรงกับเงื่อนไข' : 'ยังไม่มีบันทึก'}
            description={filtered ? 'ลองขยายช่วงวันที่ หรือค้นด้วยชื่อที่สั้นลง' : undefined}
          />
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>เวลา</th>
                    <th>ผู้ใช้</th>
                    <th>การกระทำ</th>
                    <th>เป้าหมาย</th>
                    <th>IP</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((l) => {
                    const emp = l.user?.employee;
                    // ชื่อในทะเบียนพนักงานตรงกับที่คนอ่านคุ้นเคยกว่าชื่อบัญชี
                    const name = emp
                      ? `${emp.firstName} ${emp.lastName}`.trim()
                      : (l.user?.fullName ?? l.actorEmail ?? 'ระบบ');
                    return (
                      <tr key={l.id}>
                        <td className="whitespace-nowrap text-xs text-[var(--color-ink-muted)]">
                          {formatDateTimeTh(l.createdAt)}
                        </td>
                        <td>
                          <span className="block text-sm">{name}</span>
                          <span className="block text-[0.6875rem] text-[var(--color-ink-muted)]">
                            {[emp?.employeeCode, l.user?.role].filter(Boolean).join(' · ') || null}
                          </span>
                        </td>
                        <td>
                          <span className={`badge ${ACTION_TONE(l.action)}`}>{l.action}</span>
                        </td>
                        <td className="text-xs text-[var(--color-ink-muted)]">
                          {l.entityType ? `${l.entityType}` : '-'}
                          {l.entityId ? (
                            <span className="block font-mono text-[0.625rem]">{l.entityId.slice(0, 8)}…</span>
                          ) : null}
                        </td>
                        <td className="text-xs text-[var(--color-ink-muted)] tnum">{l.ip ?? '-'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <Pagination page={page} pageCount={pageCount} total={total} params={params} />
          </>
        )}
      </Card>
    </div>
  );
}

/**
 * ตัวกรอง — ช่วงวันเวลา และชื่อ–นามสกุลพนักงาน
 *
 * เป็น <form method="get"> ธรรมดา ไม่ใช่คอมโพเนนต์ฝั่ง client: เงื่อนไขที่กรองอยู่
 * จึงอยู่ใน URL ทั้งหมด ส่งลิงก์ให้ผู้ตรวจสอบแล้วเขาเห็นชุดเดียวกันเป๊ะ กดปุ่มย้อนกลับ
 * ของเบราว์เซอร์ได้ตามปกติ และหน้ายังใช้งานได้แม้ JavaScript ยังโหลดไม่เสร็จ
 */
function AuditFilters({ from, to, who, filtered }) {
  return (
    <form method="get" className="card mb-4">
      <div className="card-body grid gap-3 sm:grid-cols-2 lg:grid-cols-4 items-end">
        <div className="field mb-0">
          <label className="label" htmlFor="audit-from">
            ตั้งแต่วันที่
          </label>
          <input id="audit-from" type="date" name="from" defaultValue={from} className="input" />
        </div>

        <div className="field mb-0">
          <label className="label" htmlFor="audit-to">
            ถึงวันที่
          </label>
          <input id="audit-to" type="date" name="to" defaultValue={to} className="input" />
        </div>

        <div className="field mb-0">
          <label className="label" htmlFor="audit-who">
            ชื่อ–นามสกุลพนักงาน
          </label>
          <input
            id="audit-who"
            type="search"
            name="who"
            defaultValue={who}
            placeholder="เช่น สมชาย หรือ ชื่อเล่น / อีเมล"
            className="input"
          />
        </div>

        <div className="flex items-center gap-2">
          <button type="submit" className="btn btn-primary btn-sm">
            ค้นหา
          </button>
          {filtered ? (
            <a href="/audit" className="btn btn-ghost btn-sm">
              ล้างตัวกรอง
            </a>
          ) : null}
        </div>
      </div>
    </form>
  );
}

/**
 * แถบเลื่อนหน้า
 *
 * เป็นลิงก์ธรรมดา ไม่ใช่ปุ่มที่ต้องรัน JS — บันทึกการใช้งานเป็นหน้าที่คนมัก
 * ส่งลิงก์ให้กันตอนตรวจสอบ URL จึงต้องพาไปหน้าเดิมได้จริง และยังกดเปิดแท็บใหม่ได้
 */
function Pagination({ page, pageCount, total, params }) {
  if (pageCount <= 1) {
    return (
      <p className="px-3 py-3 text-xs text-[var(--color-ink-muted)] border-t border-[var(--color-line)]">
        ทั้งหมด {total.toLocaleString('th-TH')} รายการ
      </p>
    );
  }

  const hrefFor = (target) => {
    const next = new URLSearchParams();
    for (const key of ['from', 'to', 'who']) {
      if (params?.[key]) next.set(key, String(params[key]));
    }
    if (target > 1) next.set('page', String(target));
    const query = next.toString();
    return query ? `?${query}` : '?';
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-3 border-t border-[var(--color-line)]">
      <p className="text-xs text-[var(--color-ink-muted)] tnum">
        หน้า {page} จาก {pageCount} · ทั้งหมด {total.toLocaleString('th-TH')} รายการ
      </p>
      <div className="flex items-center gap-1.5">
        <PageLink href={hrefFor(1)} disabled={page === 1} label="หน้าแรก" />
        <PageLink href={hrefFor(page - 1)} disabled={page === 1} label="ก่อนหน้า" />
        <PageLink href={hrefFor(page + 1)} disabled={page >= pageCount} label="ถัดไป" />
        <PageLink href={hrefFor(pageCount)} disabled={page >= pageCount} label="หน้าสุดท้าย" />
      </div>
    </div>
  );
}

function PageLink({ href, disabled, label }) {
  if (disabled) {
    return <span className="btn btn-ghost btn-sm opacity-40 pointer-events-none">{label}</span>;
  }
  return (
    <a href={href} className="btn btn-secondary btn-sm">
      {label}
    </a>
  );
}
