'use client';

import { useState } from 'react';
import toast from 'react-hot-toast';
import { Sparkles, LoaderCircle, RefreshCw, ChevronDown } from 'lucide-react';
import ChatMarkdown from '@/components/ChatMarkdown';

/**
 * วิเคราะห์พฤติกรรมการเข้างานและการลาด้วย AI
 *
 * ตัวเลขทั้งหมดคำนวณฝั่งเซิร์ฟเวอร์จากบันทึกลงเวลาและใบลาจริง โมเดลมีหน้าที่ตีความ
 * อย่างเดียว ไม่ได้คิดเลขเอง — ดู gatherWorkforceStats ใน lib/ai/analysis.js
 *
 * ยุบไว้เป็นค่าเริ่มต้นและไม่เรียกอัตโนมัติ: คนส่วนใหญ่เข้าหน้านี้มาหาพนักงานสักคน
 * ไม่ได้มาอ่านบทวิเคราะห์ และการเรียกแต่ละครั้งมีค่าใช้จ่ายกับผู้ให้บริการ AI
 *
 * ขอบเขตข้อมูลตามสิทธิ์ attendance.view ของผู้เรียก — ผู้บริหารที่ถือสิทธิ์ระดับ
 * "ทุกบริษัท" จะได้ภาพรวมทั้งเครือในครั้งเดียว
 */
export default function WorkforceAnalysisPanel() {
  const [openPanel, setOpenPanel] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [months, setMonths] = useState(3);

  async function run() {
    setBusy(true);
    try {
      const res = await fetch('/api/ai/analyze', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ scope: 'workforce', months: Number(months) }),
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
    <div className="card mb-5">
      <div className="card-header flex-wrap gap-2">
        <button
          type="button"
          className="card-title flex items-center gap-2"
          onClick={() => setOpenPanel((v) => !v)}
          aria-expanded={openPanel}
        >
          <Sparkles size={16} className="text-[var(--color-brand)]" />
          AI วิเคราะห์การเข้างานและการลา
          <ChevronDown
            size={15}
            className={`text-[var(--color-ink-muted)] transition-transform ${openPanel ? 'rotate-180' : ''}`}
          />
        </button>

        {openPanel ? (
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
        ) : null}
      </div>

      {openPanel ? (
        <div className="card-body">
          {!result && !busy ? (
            <p className="text-sm text-[var(--color-ink-soft)]">
              ระบบจะรวมสถิติการลงเวลาและใบลาในช่วงที่เลือก แยกตามเดือน วันในสัปดาห์ ประเภทการลา
              และรายบุคคล แล้วให้ AI สรุปว่ามีรูปแบบอะไรที่ควรสังเกต ควรไปคุยกับใคร
              และอะไรที่เป็นปัญหาของระบบมากกว่าปัญหาของคน
              <span className="block mt-1 text-[var(--color-ink-muted)]">
                ตัวเลขทั้งหมดมาจากข้อมูลจริงในระบบ AI ทำหน้าที่ตีความเท่านั้น —
                ใช้เป็นจุดตั้งต้นในการคุย ไม่ใช่ข้อสรุปเรื่องตัวบุคคล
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
                <Fact label="พนักงานที่มีข้อมูล" value={`${result.stats.headcount} คน`} />
                <Fact
                  label="บันทึกลงเวลา"
                  value={`${Number(result.stats.totalRecords).toLocaleString('th-TH')} วัน`}
                />
                <Fact label="อัตรามาสาย" value={`${result.stats.lateRate}%`} />
                <Fact label="วันลารวม" value={`${result.stats.totalLeaveDays} วัน`} />
                {result.stats.avgWorkedHours != null ? (
                  <Fact label="ทำงานเฉลี่ย" value={`${result.stats.avgWorkedHours} ชม./วัน`} />
                ) : null}
                <Fact label="โมเดลที่ใช้" value={result.model} />
              </div>
              <ChatMarkdown>{result.analysis}</ChatMarkdown>
            </>
          ) : null}
        </div>
      ) : null}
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
