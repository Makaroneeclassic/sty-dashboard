'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { LoaderCircle, ChartLine } from 'lucide-react';
import { toISODate } from '@/lib/thai';

const PLATFORMS = [
  { value: 'tiktok', label: 'TikTok' },
  { value: 'facebook', label: 'Facebook' },
  { value: 'instagram', label: 'Instagram' },
  { value: 'youtube', label: 'YouTube' },
  { value: 'lemon8', label: 'Lemon8' },
  { value: 'other', label: 'อื่นๆ' },
];

/**
 * Record one platform's numbers. Editors fill in the metrics; the score field
 * only appears for approvers, mirroring §5.3 — the same rule the API enforces.
 */
export default function PerformanceForm({ videoId, canScore }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    platform: 'tiktok',
    postUrl: '',
    postedAt: toISODate(new Date()),
    views: '',
    likes: '',
    comments: '',
    shares: '',
    score: '',
    note: '',
  });

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch(`/api/videos/${videoId}/performances`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...form,
          views: Number(form.views) || 0,
          likes: Number(form.likes) || 0,
          comments: Number(form.comments) || 0,
          shares: Number(form.shares) || 0,
          score: canScore && form.score !== '' ? Number(form.score) : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success('บันทึกผลงานแล้ว');
      setForm({ ...form, postUrl: '', views: '', likes: '', comments: '', shares: '', score: '', note: '' });
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="card lg:sticky lg:top-20">
      <div className="card-header">
        <h3 className="card-title flex items-center gap-2">
          <ChartLine size={16} /> บันทึกผลงาน
        </h3>
      </div>
      <div className="card-body space-y-3.5">
        <div className="field">
          <label className="label" htmlFor="platform">
            แพลตฟอร์ม
          </label>
          <select id="platform" className="select" value={form.platform} onChange={set('platform')}>
            {PLATFORMS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label className="label" htmlFor="postUrl">
            ลิงก์โพสต์
          </label>
          <input
            id="postUrl"
            type="url"
            className="input"
            placeholder="https://www.tiktok.com/@…"
            value={form.postUrl}
            onChange={set('postUrl')}
          />
        </div>

        <div className="field">
          <label className="label" htmlFor="postedAt">
            วันที่ลง
          </label>
          <input id="postedAt" type="date" className="input" value={form.postedAt} onChange={set('postedAt')} />
        </div>

        <div className="grid grid-cols-2 gap-3">
          {[
            ['views', 'ยอดวิว'],
            ['likes', 'ถูกใจ'],
            ['comments', 'คอมเมนต์'],
            ['shares', 'แชร์'],
          ].map(([key, label]) => (
            <div className="field" key={key}>
              <label className="label" htmlFor={key}>
                {label}
              </label>
              <input
                id={key}
                type="number"
                min="0"
                inputMode="numeric"
                className="input tnum"
                placeholder="0"
                value={form[key]}
                onChange={set(key)}
              />
            </div>
          ))}
        </div>

        {canScore ? (
          <div className="field">
            <label className="label" htmlFor="score">
              คะแนนผลงาน (0–10)
            </label>
            <input
              id="score"
              type="number"
              min="0"
              max="10"
              step="0.5"
              className="input tnum"
              placeholder="เช่น 8.5"
              value={form.score}
              onChange={set('score')}
            />
            <p className="hint">เฉพาะบริหาร/แอดมินเท่านั้นที่ให้คะแนนได้</p>
          </div>
        ) : null}

        <div className="field">
          <label className="label" htmlFor="note">
            หมายเหตุ
          </label>
          <textarea
            id="note"
            className="textarea min-h-16"
            placeholder="เช่น ยอดพุ่งหลังวันที่ 3 เพราะมีคนดังแชร์"
            value={form.note}
            onChange={set('note')}
          />
        </div>

        <button type="submit" className="btn btn-primary w-full" disabled={busy}>
          {busy ? <LoaderCircle size={16} className="animate-spin" /> : null}
          บันทึกผลงาน
        </button>
      </div>
    </form>
  );
}
