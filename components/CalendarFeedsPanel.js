'use client';

import { useState } from 'react';
import toast from 'react-hot-toast';
import { CalendarPlus, LoaderCircle, Trash2, CircleAlert, CircleCheck } from 'lucide-react';
import { Card } from '@/components/ui';
import { formatDateTimeTh } from '@/lib/thai';

/**
 * เชื่อม Google Calendar ด้วย "ที่อยู่ลับในรูปแบบ iCal" — ดึงมาแสดงในปฏิทินรวมอย่างเดียว
 *
 * scope = 'personal' (หน้าข้อมูลของฉัน — เห็นคนเดียว) หรือ 'company' (หน้าตั้งค่า — ทุกคนในบริษัทเห็น)
 * ลิงก์ที่วางไม่ถูกส่งกลับมาแสดงอีก — หน้าจอเห็นแค่ชื่อบัญชีแบบย่อ
 */
export default function CalendarFeedsPanel({ scope = 'personal', initialFeeds = [] }) {
  const [feeds, setFeeds] = useState(initialFeeds.filter((f) => f.scope === scope));
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [color, setColor] = useState(scope === 'company' ? '#0b8043' : '#4285f4');
  const [busy, setBusy] = useState(null);
  const [help, setHelp] = useState(initialFeeds.filter((f) => f.scope === scope).length === 0);

  async function add(e) {
    e.preventDefault();
    if (!url.trim()) return toast.error('วางลิงก์ iCal ก่อน');
    setBusy('add');
    try {
      const res = await fetch('/api/calendar/feeds', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, url, colorHex: color, scope }),
      });
      const data = await res.json();
      if (!res.ok) return toast.error(data.error ?? 'เพิ่มไม่สำเร็จ');
      setFeeds((prev) => [...prev, data.feed]);
      setName('');
      setUrl('');
      setHelp(false);
      toast.success(`เชื่อมแล้ว · พบ ${data.events} นัด — ดูได้ที่หน้าปฏิทิน`);
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(null);
    }
  }

  async function remove(feed) {
    if (!confirm(`เลิกเชื่อม "${feed.name}"? นัดจากปฏิทินนี้จะหายจากปฏิทินรวม (ใน Google ไม่ถูกแตะ)`)) return;
    setBusy(feed.id);
    try {
      const res = await fetch(`/api/calendar/feeds/${feed.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) return toast.error(data.error ?? 'ลบไม่สำเร็จ');
      setFeeds((prev) => prev.filter((f) => f.id !== feed.id));
      toast.success('เลิกเชื่อมแล้ว');
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <CalendarPlus size={16} />
          {scope === 'company' ? 'Google Calendar ของบริษัท (ทุกคนเห็น)' : 'Google Calendar ของฉัน'}
        </span>
      }
    >
      <p className="text-sm text-[var(--color-ink-soft)] mb-3">
        นัดจาก Google Calendar จะขึ้นในหน้าปฏิทินรวม
        {scope === 'company' ? ' ให้ทุกคนในบริษัทเห็น' : ' เห็นเฉพาะคุณคนเดียว'} · ดึงมาแสดงอย่างเดียว
        แก้หรือเพิ่มนัดต้องทำใน Google · อัปเดตทุก ~10 นาที (Google เองอาจช้ากว่านั้นบ้าง)
      </p>

      {feeds.length > 0 ? (
        <ul className="divide-y divide-[var(--color-line)] border border-[var(--color-line)] rounded-lg mb-4">
          {feeds.map((f) => (
            <li key={f.id} className="flex items-center gap-3 px-3 py-2.5">
              <span className="w-3 h-3 rounded-full shrink-0" style={{ background: f.colorHex }} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium truncate">{f.name}</span>
                <span className="block text-xs text-[var(--color-ink-muted)] truncate">
                  {f.account}
                  {f.lastError ? (
                    <span className="text-[var(--color-danger)] inline-flex items-center gap-1 ms-2">
                      <CircleAlert size={12} /> {f.lastError}
                    </span>
                  ) : f.lastFetchedAt ? (
                    <span className="inline-flex items-center gap-1 ms-2">
                      <CircleCheck size={12} className="text-[var(--color-ok)]" /> ดึงล่าสุด {formatDateTimeTh(f.lastFetchedAt)}
                    </span>
                  ) : null}
                </span>
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm px-2 text-[var(--color-danger)]"
                onClick={() => remove(f)}
                disabled={Boolean(busy)}
                aria-label="เลิกเชื่อม"
              >
                {busy === f.id ? <LoaderCircle size={14} className="animate-spin" /> : <Trash2 size={14} />}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <form onSubmit={add} className="grid gap-3 sm:grid-cols-[1fr_2fr_auto_auto] items-end">
        <div className="field">
          <label className="label" htmlFor={`feed-name-${scope}`}>ชื่อที่แสดง</label>
          <input
            id={`feed-name-${scope}`}
            className="input"
            placeholder={scope === 'company' ? 'เช่น ปฏิทินร้าน' : 'เช่น งาน / ส่วนตัว'}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={100}
          />
        </div>
        <div className="field">
          <label className="label" htmlFor={`feed-url-${scope}`}>ที่อยู่ลับในรูปแบบ iCal</label>
          <input
            id={`feed-url-${scope}`}
            className="input font-mono text-xs"
            placeholder="https://calendar.google.com/calendar/ical/…/private-…/basic.ics"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            autoComplete="off"
            spellCheck="false"
          />
        </div>
        <div className="field">
          <label className="label" htmlFor={`feed-color-${scope}`}>สี</label>
          <input
            id={`feed-color-${scope}`}
            type="color"
            className="h-10 w-12 rounded border border-[var(--color-line)] bg-transparent"
            value={color}
            onChange={(e) => setColor(e.target.value)}
          />
        </div>
        <button type="submit" className="btn btn-primary" disabled={Boolean(busy)}>
          {busy === 'add' ? <LoaderCircle size={16} className="animate-spin" /> : <CalendarPlus size={16} />}
          เชื่อม
        </button>
      </form>

      <button type="button" className="btn btn-ghost btn-sm mt-2 px-0" onClick={() => setHelp((v) => !v)}>
        {help ? 'ซ่อนวิธีหาลิงก์' : 'หาลิงก์ได้จากไหน?'}
      </button>
      {help ? (
        <ol className="mt-1 list-decimal ps-5 text-sm text-[var(--color-ink-soft)] space-y-1">
          <li>
            เปิด <strong>calendar.google.com</strong> บนคอมพิวเตอร์ (แอปมือถือไม่มีเมนูนี้)
          </li>
          <li>กด ⚙️ มุมขวาบน → <strong>การตั้งค่า</strong></li>
          <li>แถบซ้าย หัวข้อ &ldquo;การตั้งค่าสำหรับปฏิทินของฉัน&rdquo; → คลิกชื่อปฏิทินที่ต้องการ</li>
          <li>
            เลื่อนลงไปล่างสุด หา <strong>&ldquo;ที่อยู่ลับในรูปแบบ iCal&rdquo;</strong> (Secret address in iCal format)
            → กดไอคอนคัดลอก แล้ววางในช่องด้านบน
          </li>
          <li className="text-xs text-[var(--color-ink-muted)]">
            ลิงก์นี้ใครได้ไปก็เปิดดูปฏิทินได้ อย่าส่งให้คนอื่น — ระบบเก็บแบบเข้ารหัส ถ้าเผลอหลุดให้กด
            &ldquo;รีเซ็ต&rdquo; ใน Google แล้วมาเชื่อมใหม่
          </li>
        </ol>
      ) : null}
    </Card>
  );
}
