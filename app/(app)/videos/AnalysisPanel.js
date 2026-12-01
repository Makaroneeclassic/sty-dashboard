'use client';

import { useState } from 'react';
import toast from 'react-hot-toast';
import { Sparkles, LoaderCircle, RefreshCw } from 'lucide-react';
import ChatMarkdown from '@/components/ChatMarkdown';

/**
 * วิเคราะห์ผลงานวิดีโอด้วย AI (Phase 3)
 *
 * ตัวเลขทั้งหมดคำนวณฝั่งเซิร์ฟเวอร์จากฐานข้อมูลจริงก่อนส่งให้โมเดล โมเดลมีหน้าที่
 * ตีความอย่างเดียว ไม่ได้คิดเลขเอง — ดู lib/ai/analysis.js
 *
 * ไม่เรียกอัตโนมัติตอนเปิดหน้า เพราะแต่ละครั้งมีค่าใช้จ่ายกับผู้ให้บริการ
 * และคนส่วนใหญ่เข้าหน้านี้มาดูรายการคลิป ไม่ได้มาอ่านบทวิเคราะห์
 */
export default function AnalysisPanel() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [months, setMonths] = useState(3);

  async function run() {
    setBusy(true);
    try {
      const res = await fetch('/api/ai/analyze', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ scope: 'videos', months: Number(months) }),
      });
      const data = await res.json();

      if (res.status === 422) {
        toast(data.error, { icon: '📭' });
        setResult(null);
        return;
      }
      if (!res.ok) {
        toast.error(data.error ?? 'วิเคราะห์ไม่สำเร็จ');
        return;
      }

      setResult(data);
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <div className="card-header flex-wrap gap-2">
        <h3 className="card-title flex items-center gap-2">
          <Sparkles size={16} className="text-[var(--color-brand)]" /> วิเคราะห์ผลงานด้วย AI
        </h3>
        <div className="flex items-center gap-2">
          <select
            className="select"
            style={{ width: 'auto' }}
            value={months}
            onChange={(e) => setMonths(e.target.value)}
            disabled={busy}
          >
            <option value={1}>ย้อนหลัง 1 เดือน</option>
            <option value={3}>ย้อนหลัง 3 เดือน</option>
            <option value={6}>ย้อนหลัง 6 เดือน</option>
            <option value={12}>ย้อนหลัง 1 ปี</option>
          </select>
          <button className="btn btn-primary btn-sm" onClick={run} disabled={busy}>
            {busy ? (
              <LoaderCircle size={15} className="animate-spin" />
            ) : result ? (
              <RefreshCw size={15} />
            ) : (
              <Sparkles size={15} />
            )}
            {busy ? 'กำลังวิเคราะห์…' : result ? 'วิเคราะห์ใหม่' : 'เริ่มวิเคราะห์'}
          </button>
        </div>
      </div>

      <div className="card-body">
        {!result && !busy ? (
          <p className="text-sm text-[var(--color-ink-soft)]">
            ระบบจะรวมยอดวิว การมีส่วนร่วม และคะแนนของคลิปทั้งหมดในช่วงที่เลือก
            แยกตามแพลตฟอร์ม ผู้ตัดต่อ และเดือน แล้วให้ AI สรุปว่าอะไรได้ผลและควรปรับอะไร
            <span className="block mt-1 text-[var(--color-ink-muted)]">
              ตัวเลขทั้งหมดมาจากข้อมูลจริงในระบบ AI ทำหน้าที่ตีความเท่านั้น
            </span>
          </p>
        ) : null}

        {busy ? (
          <p className="flex items-center gap-2 text-sm text-[var(--color-ink-muted)]">
            <LoaderCircle size={15} className="animate-spin" /> กำลังอ่านตัวเลขและสรุปผล…
          </p>
        ) : null}

        {result ? (
          <>
            <div className="flex flex-wrap gap-4 pb-3 mb-3 border-b border-[var(--color-line)] text-sm">
              <Fact label="โพสต์ที่วิเคราะห์" value={`${result.stats.totalPosts} รายการ`} />
              <Fact label="ยอดวิวรวม" value={Number(result.stats.totalViews).toLocaleString('th-TH')} />
              <Fact label="แพลตฟอร์ม" value={`${result.stats.byPlatform.length} ช่องทาง`} />
              <Fact label="โมเดลที่ใช้" value={result.model} />
            </div>
            <ChatMarkdown>{result.analysis}</ChatMarkdown>
          </>
        ) : null}
      </div>
    </div>
  );
}

function Fact({ label, value }) {
  return (
    <div>
      <p className="text-xs text-[var(--color-ink-muted)]">{label}</p>
      <p className="tnum font-medium">{value}</p>
    </div>
  );
}
