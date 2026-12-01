'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { LoaderCircle, PhoneCall, Plus } from 'lucide-react';
import { formatBaht, formatDateTh, formatDateTimeTh } from '@/lib/thai';

const CHANNELS = {
  call: 'โทรศัพท์',
  line: 'LINE',
  email: 'อีเมล',
  visit: 'เข้าพบ',
  other: 'ช่องทางอื่น',
};

/**
 * ติดตามหนี้ — ประวัติการทวงและวันที่ลูกค้ารับปากว่าจะจ่าย
 *
 * ขึ้นเฉพาะเอกสารที่ยังเก็บเงินไม่ครบ ใบที่จ่ายครบแล้วไม่มีอะไรให้ตาม การโชว์
 * แผงเปล่าไว้ทุกใบมีแต่ทำให้หน้ายาวขึ้นโดยไม่ได้อะไร
 *
 * "รับปากว่าจะจ่ายวันไหน" เป็นช่องแยกจากหมายเหตุ เพราะเป็นข้อมูลที่ต้องเอาไป
 * เรียงลำดับและเตือนต่อได้ ไม่ใช่ข้อความที่คนต้องอ่านเองทุกครั้ง
 */
export default function FollowUpPanel({ documentId, outstanding, initial = [] }) {
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ channel: 'call', note: '', promisedAt: '' });

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(event) {
    event.preventDefault();
    if (!form.note.trim()) {
      toast.error('กรุณาบันทึกว่าติดตามแล้วได้ความว่าอย่างไร');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch(`/api/sales/${documentId}/follow-up`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      setItems((list) => [data.followUp, ...list]);
      setForm({ channel: 'call', note: '', promisedAt: '' });
      setOpen(false);
      toast.success('บันทึกการติดตามแล้ว');
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  const latestPromise = items.find((i) => i.promisedAt)?.promisedAt ?? null;

  return (
    <div className="card no-print">
      <div className="card-header flex flex-wrap items-center justify-between gap-2">
        <h3 className="card-title flex items-center gap-2">
          <PhoneCall size={16} /> ติดตามหนี้ ({items.length} ครั้ง)
        </h3>
        <button className="btn btn-secondary btn-sm" onClick={() => setOpen((v) => !v)}>
          <Plus size={14} /> บันทึกการติดตาม
        </button>
      </div>

      <div className="card-body space-y-3">
        <p className="text-sm">
          ค้างชำระอยู่ <span className="font-semibold tnum">{formatBaht(outstanding)}</span>
          {latestPromise ? (
            <span className="text-[var(--color-ink-soft)]">
              {' '}
              · ลูกค้ารับปากว่าจะจ่ายวันที่ {formatDateTh(latestPromise)}
            </span>
          ) : null}
        </p>

        {open ? (
          <form onSubmit={submit} className="rounded-lg border border-[var(--color-line)] p-3 space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="field mb-0">
                <label className="label">ช่องทาง</label>
                <select className="select" value={form.channel} onChange={set('channel')}>
                  {Object.entries(CHANNELS).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field mb-0">
                <label className="label">ลูกค้ารับปากว่าจะจ่ายวันที่</label>
                <input type="date" className="input" value={form.promisedAt} onChange={set('promisedAt')} />
                <p className="hint">เว้นว่างได้ถ้ายังไม่ได้คำตอบ</p>
              </div>
            </div>

            <div className="field mb-0">
              <label className="label">
                บันทึก <span className="text-[var(--color-danger)]">*</span>
              </label>
              <textarea
                className="textarea"
                rows={2}
                placeholder="เช่น คุยกับฝ่ายบัญชี รอบวางบิลวันที่ 25 จ่ายสิ้นเดือน"
                value={form.note}
                onChange={set('note')}
                required
              />
            </div>

            <div className="flex justify-end gap-2">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>
                ยกเลิก
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} บันทึก
              </button>
            </div>
          </form>
        ) : null}

        {items.length === 0 ? (
          <p className="text-sm text-[var(--color-ink-muted)]">
            ยังไม่เคยบันทึกการติดตาม — กดปุ่มด้านบนหลังโทรหรือส่งไลน์ทวงลูกค้า
            เพื่อให้ทีมรู้ว่าใครทวงไปแล้วเมื่อไร
          </p>
        ) : (
          <ul className="divide-y divide-[var(--color-line)]">
            {items.map((f) => (
              <li key={f.id} className="py-2 text-sm">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="badge badge-neutral">{CHANNELS[f.channel] ?? f.channel}</span>
                  <span className="text-xs text-[var(--color-ink-muted)]">
                    {formatDateTimeTh(f.createdAt)} · {f.createdBy?.fullName ?? ''}
                  </span>
                  {f.promisedAt ? (
                    <span className="text-xs text-[var(--color-brand)]">
                      นัดจ่าย {formatDateTh(f.promisedAt)}
                    </span>
                  ) : null}
                  <span className="text-xs text-[var(--color-ink-muted)] tnum ms-auto">
                    ค้างตอนนั้น {formatBaht(f.outstandingAtTime, { decimals: 0 })}
                  </span>
                </div>
                <p className="mt-0.5 text-[var(--color-ink-soft)]">{f.note}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
