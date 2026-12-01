'use client';

import { useEffect, useState } from 'react';
import { History, LoaderCircle, ArrowRight, Plus, Minus, PenLine } from 'lucide-react';
import { formatDateTimeTh } from '@/lib/thai';
import { formatFieldValue } from '@/lib/sales-edit';

/**
 * ประวัติการเปลี่ยนแปลงของเอกสารหนึ่งใบ
 *
 * โหลดตอนกางแผงเท่านั้น (ไม่ใช่ตอนเปิดหน้า) — คนส่วนใหญ่เข้ามาดูตัวเอกสาร
 * ไม่ได้เข้ามาดูว่าใครแก้อะไร การดึงมาทุกครั้งคือ query ที่เสียเปล่าเกือบทั้งหมด
 *
 * แถวที่เป็นการแก้ไขจะกางให้เห็นเป็นช่อง ๆ ว่า "จากอะไร → เป็นอะไร"
 * เพราะประวัติที่บอกแค่ว่า "มีคนแก้" ไม่ช่วยอะไรตอนต้องตามเรื่องกับลูกค้า
 */
export default function HistoryPanel({ documentId }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!open || rows || loading) return;
    setLoading(true);
    fetch(`/api/sales/${documentId}/history`)
      .then((res) => res.json().then((body) => ({ okStatus: res.ok, body })))
      .then(({ okStatus, body }) => {
        if (!okStatus) setError(body.error ?? 'โหลดประวัติไม่สำเร็จ');
        else setRows(body.history ?? []);
      })
      .catch(() => setError('ติดต่อเซิร์ฟเวอร์ไม่ได้'))
      .finally(() => setLoading(false));
  }, [open, rows, loading, documentId]);

  return (
    <section className="card mt-5">
      <button
        type="button"
        className="card-header w-full text-start"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <h3 className="card-title flex items-center gap-2">
          <History size={16} /> ประวัติการเปลี่ยนแปลง
        </h3>
        <span className="text-sm text-[var(--color-ink-muted)]">{open ? 'ซ่อน' : 'ดูประวัติ'}</span>
      </button>

      {open ? (
        <div className="card-body">
          {loading ? (
            <p className="flex items-center gap-2 text-sm text-[var(--color-ink-muted)]">
              <LoaderCircle size={15} className="animate-spin" /> กำลังโหลดประวัติ…
            </p>
          ) : error ? (
            <p className="text-sm text-[var(--color-danger)]">{error}</p>
          ) : rows?.length ? (
            <ol className="space-y-3">
              {rows.map((row) => (
                <li
                  key={row.id}
                  className="border-s-2 border-[var(--color-line-strong)] ps-3.5 pb-1"
                >
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="text-sm font-semibold">{row.label}</span>
                    <span className="text-xs text-[var(--color-ink-muted)]">
                      {formatDateTimeTh(row.at)} · {row.actor}
                    </span>
                  </div>

                  {row.detail ? (
                    <p className="text-sm text-[var(--color-ink-soft)] mt-0.5">{row.detail}</p>
                  ) : null}

                  {row.reason ? (
                    <p className="text-sm mt-1 rounded-md bg-[var(--color-surface-muted)] px-2.5 py-1.5">
                      เหตุผล: {row.reason}
                    </p>
                  ) : null}

                  {row.changes?.length ? (
                    <ul className="mt-1.5 space-y-1">
                      {row.changes.map((c) => (
                        <li key={c.field} className="flex flex-wrap items-baseline gap-1.5 text-sm">
                          <span className="text-[var(--color-ink-muted)]">{c.label}</span>
                          <span className="line-through text-[var(--color-ink-muted)]">
                            {formatFieldValue(c.field, c.from)}
                          </span>
                          <ArrowRight size={12} className="text-[var(--color-ink-muted)]" />
                          <span className="font-medium">{formatFieldValue(c.field, c.to)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  {row.itemChanges?.length ? (
                    <ul className="mt-1.5 space-y-1">
                      {row.itemChanges.map((c, i) => (
                        <li key={`${c.name}-${i}`} className="flex items-baseline gap-1.5 text-sm">
                          <ItemIcon kind={c.kind} />
                          <span className="font-medium">{c.name}</span>
                          <span className="text-[var(--color-ink-muted)]">{c.detail}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  {row.action === 'sales.update' && !row.changes?.length && !row.itemChanges?.length ? (
                    <p className="text-sm text-[var(--color-ink-muted)] mt-0.5">
                      บันทึกทับโดยไม่มีค่าใดเปลี่ยน
                    </p>
                  ) : null}
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-[var(--color-ink-muted)]">ยังไม่มีการเปลี่ยนแปลงที่บันทึกไว้</p>
          )}
        </div>
      ) : null}
    </section>
  );
}

function ItemIcon({ kind }) {
  if (kind === 'added') return <Plus size={13} className="text-[var(--color-ok)] shrink-0" />;
  if (kind === 'removed') return <Minus size={13} className="text-[var(--color-danger)] shrink-0" />;
  return <PenLine size={13} className="text-[var(--color-ink-muted)] shrink-0" />;
}
