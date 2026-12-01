'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { CircleCheck, LoaderCircle, Save, TriangleAlert } from 'lucide-react';
import { Card } from '@/components/ui';

/**
 * การเชื่อมต่อระดับระบบของทุกช่องทาง — การ์ดเดียว แยกเป็นแถบ
 *
 * เดิมเป็นการ์ดแยกต่อช่องทาง เรียงต่อกันลงมา หน้ายาวขึ้นเรื่อย ๆ ทุกครั้งที่เพิ่ม
 * ช่องทาง ทั้งที่เนื้อหาเป็นเรื่องเดียวกัน (กรอกกุญแจของบริการภายนอก)
 *
 * ป้ายสถานะอยู่บนแถบแต่ละอัน จึงเห็นได้ทันทีว่าช่องทางไหนพร้อมส่งแล้วโดยไม่ต้องกดเข้าไปดู
 *
 * ค่าลับแสดงเป็นค่าที่ปิดบัง — ไม่แตะช่องไหน ระบบไม่เขียนทับของเดิม
 */
export default function ConnectionCard({ channels }) {
  const router = useRouter();
  const [active, setActive] = useState(channels[0]?.key ?? 'line');
  const [values, setValues] = useState({});
  const [busy, setBusy] = useState(false);

  const current = channels.find((c) => c.key === active) ?? channels[0];

  async function save(event) {
    event.preventDefault();
    const changed = Object.entries(values).filter(([, v]) => v !== '');
    if (changed.length === 0) {
      toast('ยังไม่ได้แก้อะไร', { icon: 'ℹ️' });
      return;
    }

    setBusy(true);
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        // /api/settings รับเป็น { key: value } ตรง ๆ ไม่ได้ห่อด้วยคีย์ settings
        body: JSON.stringify(Object.fromEntries(changed)),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success('บันทึกค่าแล้ว');
      setValues({});
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="การเชื่อมต่อระดับระบบ">
      <div className="flex gap-1 border-b border-[var(--color-line)] mb-4">
        {channels.map((c) => (
          <button
            key={c.key}
            type="button"
            onClick={() => setActive(c.key)}
            className={`flex items-center gap-2 px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
              active === c.key
                ? 'border-[var(--color-brand)] text-[var(--color-brand)]'
                : 'border-transparent text-[var(--color-ink-soft)] hover:text-[var(--color-ink)]'
            }`}
          >
            {c.label}
            {c.ready ? (
              <CircleCheck size={14} className="text-[var(--color-ok)]" aria-label="พร้อมส่ง" />
            ) : (
              <TriangleAlert size={14} className="text-[var(--color-warn)]" aria-label="ยังส่งจริงไม่ได้" />
            )}
          </button>
        ))}
      </div>

      <form onSubmit={save} className="space-y-4">
        <p className="text-sm text-[var(--color-ink-soft)] leading-relaxed">
          {current.ready ? current.readyHint : current.notReadyHint}
        </p>

        <div className="grid gap-4 sm:grid-cols-2">
          {current.settings.map((s) => (
            <div key={s.key} className="field mb-0">
              <label className="label" htmlFor={s.key}>
                {s.label}
              </label>
              <input
                id={s.key}
                className="input font-mono text-sm"
                placeholder={
                  s.display
                    ? `${s.display}${s.source === 'env' ? ' (จาก .env)' : ''} — เว้นว่างถ้าไม่เปลี่ยน`
                    : 'ยังไม่ได้ตั้งค่า'
                }
                value={values[s.key] ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, [s.key]: e.target.value }))}
                autoComplete="off"
              />
              {s.hint ? <p className="hint">{s.hint}</p> : null}
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-[var(--color-ink-muted)]">{current.footerNote}</p>
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
            {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Save size={14} />} บันทึก
          </button>
        </div>
      </form>
    </Card>
  );
}
