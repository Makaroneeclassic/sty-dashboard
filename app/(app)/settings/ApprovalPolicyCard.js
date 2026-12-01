'use client';

import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { LoaderCircle, Plus, Save, Trash2, Workflow } from 'lucide-react';
import { formatBaht } from '@/lib/thai';

const MODULES = [
  { key: 'purchase', label: 'ใบขอซื้อ' },
  { key: 'expense', label: 'เบิกจ่าย' },
];

const ROLES = [
  { key: 'admin', label: 'แอดมิน / หัวหน้าฝ่าย' },
  { key: 'management', label: 'ผู้บริหาร' },
  { key: 'owner', label: 'เจ้าของระบบ' },
];

/**
 * ตั้งสายอนุมัติตามวงเงิน
 *
 * ตารางขั้นบันได: ใบที่ยอด "ตั้งแต่" เท่าไรขึ้นไป ต้องผ่านใครบ้างตามลำดับ
 * ไม่มีบรรทัดที่ตรงกับยอดนั้น = อนุมัติขั้นเดียวเหมือนเดิม ซึ่งเป็นค่าตั้งต้นของทุกบริษัท
 *
 * คนเดียวกันกดสองขั้นไม่ได้ (ตรวจที่เซิร์ฟเวอร์) — ไม่งั้นการมีหลายขั้นก็ไม่มีความหมาย
 */
export default function ApprovalPolicyCard({ companyId }) {
  const [module, setModule] = useState('purchase');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetch(`/api/approval-policies?module=${module}${companyId ? `&company=${companyId}` : ''}`)
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        setRows(
          (d.policies ?? []).map((p) => ({
            minAmount: String(Number(p.minAmount)),
            roles: Array.isArray(p.roles) ? p.roles : [],
          }))
        );
      })
      .catch(() => {})
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [module, companyId]);

  function addRow() {
    setRows((list) => [...list, { minAmount: '', roles: ['admin', 'management'] }]);
  }

  function toggleRole(index, role) {
    setRows((list) =>
      list.map((row, i) => {
        if (i !== index) return row;
        const roles = row.roles.includes(role)
          ? row.roles.filter((r) => r !== role)
          // เรียงตามลำดับอำนาจเสมอ — สายอนุมัติที่ผู้บริหารมาก่อนหัวหน้าไม่สมเหตุผล
          : ROLES.filter((r) => r.key === role || row.roles.includes(r.key)).map((r) => r.key);
        return { ...row, roles };
      })
    );
  }

  async function save() {
    setBusy(true);
    try {
      const res = await fetch('/api/approval-policies', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          module,
          companyId,
          policies: rows.map((r) => ({ minAmount: Number(r.minAmount) || 0, roles: r.roles })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success('บันทึกสายอนุมัติแล้ว');
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <div className="card-header flex flex-wrap items-center justify-between gap-2">
        <h3 className="card-title flex items-center gap-2">
          <Workflow size={16} /> สายอนุมัติตามวงเงิน
        </h3>
        <div className="flex gap-1.5">
          {MODULES.map((m) => (
            <button
              key={m.key}
              type="button"
              className={`btn btn-sm ${module === m.key ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => setModule(m.key)}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      <div className="card-body space-y-3">
        <p className="text-sm text-[var(--color-ink-soft)] leading-relaxed">
          ใบที่ยอด <strong>ตั้งแต่</strong> วงเงินที่กำหนดขึ้นไป ต้องผ่านผู้อนุมัติทุกขั้นที่ติ๊กไว้ตามลำดับ ·
          ยอดที่ไม่ตรงกับบรรทัดไหนเลยจะอนุมัติขั้นเดียวเหมือนเดิม ·
          <strong>คนเดียวกันกดสองขั้นไม่ได้</strong>
        </p>

        {loading ? (
          <p className="text-sm text-[var(--color-ink-muted)] flex items-center gap-2">
            <LoaderCircle size={14} className="animate-spin" /> กำลังโหลด…
          </p>
        ) : (
          <>
            {rows.length === 0 ? (
              <p className="text-sm text-[var(--color-ink-muted)]">
                ยังไม่ได้ตั้งกติกา — ตอนนี้ทุกใบอนุมัติขั้นเดียว
              </p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th style={{ width: '12rem' }}>ยอดตั้งแต่ (บาท)</th>
                      <th>ต้องผ่าน</th>
                      <th style={{ width: '3rem' }} />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, index) => (
                      <tr key={index}>
                        <td>
                          <input
                            type="number"
                            min="0"
                            step="100"
                            className="input tnum text-end"
                            value={row.minAmount}
                            onChange={(e) =>
                              setRows((list) =>
                                list.map((r, i) => (i === index ? { ...r, minAmount: e.target.value } : r))
                              )
                            }
                          />
                          {Number(row.minAmount) > 0 ? (
                            <span className="hint tnum">{formatBaht(Number(row.minAmount), { decimals: 0 })}</span>
                          ) : null}
                        </td>
                        <td>
                          <div className="flex flex-wrap gap-1.5">
                            {ROLES.map((r) => (
                              <button
                                key={r.key}
                                type="button"
                                className={`btn btn-sm ${row.roles.includes(r.key) ? 'btn-primary' : 'btn-ghost'}`}
                                onClick={() => toggleRole(index, r.key)}
                              >
                                {r.label}
                              </button>
                            ))}
                          </div>
                          <p className="hint">
                            {row.roles.length > 0
                              ? `ลำดับ: ${row.roles.map((k) => ROLES.find((r) => r.key === k)?.label).join(' → ')}`
                              : 'ต้องเลือกอย่างน้อยหนึ่งขั้น'}
                          </p>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm px-2"
                            onClick={() => setRows((list) => list.filter((_, i) => i !== index))}
                            aria-label="ลบบรรทัดนี้"
                          >
                            <Trash2 size={15} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex flex-wrap justify-between gap-2">
              <button type="button" className="btn btn-ghost btn-sm" onClick={addRow}>
                <Plus size={15} /> เพิ่มขั้นวงเงิน
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={busy}>
                {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Save size={14} />} บันทึก
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
