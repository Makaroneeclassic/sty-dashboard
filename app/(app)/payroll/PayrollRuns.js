'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import toast from 'react-hot-toast';
import { Plus, LoaderCircle, Calendar, MoreHorizontal, Eye, Lock, Banknote } from 'lucide-react';
import { Card, StatusBadge, EmptyState } from '@/components/ui';
import { formatBaht, formatDateTh } from '@/lib/thai';
import { PAYROLL_STATUS_LABEL, parsePeriod, periodOptions } from '@/lib/payroll';

const STATUS_TONE = { open: 'pending', locked: 'approved', paid: 'paid', cancelled: 'cancelled' };

/**
 * รายการรอบเงินเดือนทั้งหมดของบริษัทที่เลือก
 *
 * เปลี่ยนจากเดิมที่ดูได้ทีละรอบ — ฝ่ายบุคคลต้องเห็นว่ารอบไหนปิดแล้ว รอบไหนยังค้าง
 * และรอบไหนจ่ายเงินไปแล้ว โดยไม่ต้องกดเปลี่ยนเดือนทีละครั้ง
 *
 * บริษัทเลือกได้เฉพาะผู้ที่มีสิทธิ์ข้ามบริษัท (เจ้าของ/บริหาร) — แอดมินเห็นบริษัท
 * ตัวเองรายการเดียวจึงไม่ต้องมีช่องเลือกให้รก
 */
export default function PayrollRuns({ companies, companyId, runs, canRun, canPickCompany = false }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newPeriod, setNewPeriod] = useState(periodOptions({ count: 6 })[0]?.period ?? '');
  /**
   * บริษัทที่จะสร้างรอบให้ — เริ่มที่บริษัทที่กำลังดูอยู่
   *
   * แยกจากตัวเลือกบริษัทด้านบน (ซึ่งเป็นตัวกรองของหน้า) เพราะคนทำเงินเดือนทั้งเครือ
   * มักไล่สร้างรอบให้ทุกบริษัทรวดเดียว การต้องสลับหน้าไปมาทีละบริษัททำให้พลาดง่าย
   */
  const [targetCompany, setTargetCompany] = useState(companyId ?? companies[0]?.id ?? '');
  /** เมนูที่เปิดอยู่ พร้อมพิกัดบนจอ — ดูเหตุผลที่ต้องเก็บพิกัดใน openMenu() */
  const [menu, setMenu] = useState(null);

  const hrefOf = (run) => `/payroll?period=${run.period}${companyId ? `&company=${companyId}` : ''}`;

  /**
   * เปิดเมนูของแถวหนึ่ง
   *
   * เมนูถูกวาดเป็นชั้นลอย (position: fixed) โดยคำนวณพิกัดจากปุ่มที่กด แทนที่จะวาง
   * absolute ไว้ในเซลล์ — เพราะ .table-wrap ตั้ง overflow-x: auto ไว้ ซึ่งตามสเปก CSS
   * ทำให้แกนตั้งกลายเป็น auto ตามไปด้วย เมนูที่ยื่นพ้นตารางจึงถูกตัดหายไปทั้งอัน
   * (อาการที่เจอคือ "กดสามจุดแล้วไม่มีอะไรขึ้น" ทั้งที่เมนูเปิดอยู่จริง)
   */
  function openMenu(button, run) {
    if (menu?.run?.id === run.id) {
      setMenu(null);
      return;
    }
    const rect = button.getBoundingClientRect();
    setMenu({ run, top: rect.bottom + 4, right: window.innerWidth - rect.right });
  }

  // เลื่อนหน้าหรือย่อ–ขยายจอแล้วเมนูจะลอยผิดที่ ปิดทิ้งไปเลยง่ายกว่าไล่ตามตำแหน่ง
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [menu]);

  async function createRun() {
    setBusy(true);
    try {
      const res = await fetch('/api/payroll', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ period: newPeriod, companyId: targetCompany || companyId }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'สร้างรอบไม่สำเร็จ');
        return;
      }
      toast.success(`คำนวณรอบ ${parsePeriod(newPeriod)?.label} แล้ว`);
      setCreating(false);
      const target = targetCompany || companyId;
      router.push(`/payroll?period=${newPeriod}${target ? `&company=${target}` : ''}`);
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  const multiCompany = companies.length > 1;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {multiCompany ? (
          <select
            className="select w-64"
            value={companyId ?? ''}
            onChange={(e) => router.push(`/payroll?company=${e.target.value}`)}
          >
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        ) : (
          <p className="text-sm font-medium">{companies[0]?.name}</p>
        )}

        {canRun ? (
          <button className="btn btn-primary btn-sm" onClick={() => setCreating((v) => !v)}>
            <Plus size={15} /> สร้างรอบใหม่
          </button>
        ) : null}
      </div>

      {creating ? (
        <Card>
          <div className="flex flex-wrap items-end gap-3">
            {/* เลือกบริษัทปลายทางได้เฉพาะคนที่มีสิทธิ์ข้ามบริษัท — คนอื่นสร้างให้
                บริษัทตัวเองเท่านั้น (ฝั่งเซิร์ฟเวอร์ตรวจซ้ำอีกชั้น) */}
            {canPickCompany && companies.length > 1 ? (
              <div className="field mb-0 flex-1 min-w-48">
                <label className="label" htmlFor="new-company">
                  บริษัท
                </label>
                <select
                  id="new-company"
                  className="select"
                  value={targetCompany}
                  onChange={(e) => setTargetCompany(e.target.value)}
                >
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <p className="hint">สร้างรอบให้บริษัทอื่นได้โดยไม่ต้องสลับหน้า</p>
              </div>
            ) : null}

            <div className="field mb-0 flex-1 min-w-48">
              <label className="label" htmlFor="new-period">
                เลือกงวดที่จะคำนวณ
              </label>
              <select
                id="new-period"
                className="select"
                value={newPeriod}
                onChange={(e) => setNewPeriod(e.target.value)}
              >
                {periodOptions({ count: 12 }).map((o) => (
                  <option key={o.period} value={o.period}>
                    {o.label}
                  </option>
                ))}
              </select>
              <p className="hint">
                งวดที่คำนวณไว้แล้วจะถูกคิดใหม่ทับของเดิม โดยเก็บรายการปรับเพิ่ม/ลดที่กรอกไว้
              </p>
            </div>
            <button className="btn btn-ghost" onClick={() => setCreating(false)}>
              ยกเลิก
            </button>
            <button className="btn btn-primary" onClick={createRun} disabled={busy}>
              {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Calendar size={16} />}
              คำนวณงวดนี้
            </button>
          </div>
        </Card>
      ) : null}

      <Card title={`รายการเงินเดือน/ค่าจ้าง (${runs.length})`} bodyClass="">
        {runs.length === 0 ? (
          <EmptyState
            icon="Calculator"
            title="ยังไม่มีรอบเงินเดือน"
            description={canRun ? 'กดปุ่ม “สร้างรอบใหม่” เพื่อคำนวณงวดแรก' : undefined}
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>ช่วงวันที่</th>
                  <th>วันที่ชำระ</th>
                  <th className="num">พนักงาน</th>
                  <th className="num">รวมเงินเดือน/ค่าจ้าง</th>
                  <th className="num">ยอดจ่ายรวมสุทธิ</th>
                  <th>สถานะ</th>
                  <th style={{ width: '3rem' }} />
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr
                    key={r.id}
                    // ทั้งแถวกดเปิดงวดได้ — คนที่มองรายการนี้อยู่ต้องการเข้าไปดูงวดนั้น
                    // ไม่ใช่มาหาปุ่มเล็ก ๆ ทางขวาก่อน
                    onClick={() => router.push(hrefOf(r))}
                    className="cursor-pointer hover:bg-[var(--color-surface-muted)]"
                  >
                    <td className="whitespace-nowrap">
                      <span className="font-medium">
                        {formatDateTh(r.periodStart)} – {formatDateTh(r.periodEnd)}
                      </span>
                      <span className="block text-xs text-[var(--color-ink-muted)]">
                        งวด {parsePeriod(r.period)?.label ?? r.period}
                      </span>
                    </td>
                    <td className="whitespace-nowrap text-sm">
                      {r.payDate ? (
                        formatDateTh(r.payDate)
                      ) : (
                        <span className="text-[var(--color-ink-muted)]">ยังไม่กำหนด</span>
                      )}
                    </td>
                    <td className="num tnum">{r.employeeCount}</td>
                    <td className="num tnum">{formatBaht(r.totalGross, { decimals: 2 })}</td>
                    <td className="num tnum font-semibold">
                      {formatBaht(r.totalNet, { decimals: 2 })}
                      {r.paidAt ? (
                        <span className="block text-xs font-normal text-[var(--color-ink-muted)]">
                          จ่ายแล้ว
                        </span>
                      ) : null}
                    </td>
                    <td>
                      <StatusBadge
                        status={STATUS_TONE[r.status] ?? 'draft'}
                        label={PAYROLL_STATUS_LABEL[r.status] ?? r.status}
                      />
                    </td>
                    <td>
                      <button
                        className="p-1.5 text-[var(--color-ink-muted)] hover:text-[var(--color-ink)] rounded hover:bg-[var(--color-surface-muted)]"
                        onClick={(e) => {
                          e.stopPropagation();
                          openMenu(e.currentTarget, r);
                        }}
                        aria-label="เมนูของรอบนี้"
                        aria-expanded={menu?.run?.id === r.id}
                      >
                        <MoreHorizontal size={16} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* ---- เมนูของแถว วาดนอกตารางเพื่อไม่ให้ถูก overflow ของ .table-wrap ตัด ---- */}
      {menu ? (
        <>
          <button
            type="button"
            className="fixed inset-0 z-40 cursor-default"
            onClick={() => setMenu(null)}
            aria-label="ปิดเมนู"
          />
          <div
            className="fixed z-50 w-56 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] shadow-lg py-1"
            style={{ top: menu.top, right: menu.right }}
          >
            <Link
              href={hrefOf(menu.run)}
              className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-[var(--color-surface-muted)]"
              onClick={() => setMenu(null)}
            >
              <Eye size={14} /> เปิดรายละเอียดงวด
            </Link>
            {menu.run.status === 'open' ? (
              <span className="flex items-center gap-2 px-3 py-2 text-sm text-[var(--color-ink-muted)]">
                <Lock size={14} /> ปิดรอบได้ในหน้ารายละเอียด
              </span>
            ) : null}
            {menu.run.status === 'locked' ? (
              <span className="flex items-center gap-2 px-3 py-2 text-sm text-[var(--color-ink-muted)]">
                <Banknote size={14} /> บันทึกจ่ายได้ในหน้ารายละเอียด
              </span>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
