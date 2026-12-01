'use client';

import { useState } from 'react';
import { Download, X } from 'lucide-react';
import { toISODate } from '@/lib/thai';

/**
 * ดาวน์โหลดไทม์ไลน์คลังวัตถุดิบเป็น CSV โดยเลือกช่วงวันที่เอง
 *
 * ช่วงวันที่ไม่ได้อยู่บน URL ของหน้านี้ (ต่างจากหน้ารายงานอื่นที่มีตัวกรองวันอยู่แล้ว)
 * จึงต้องถามตอนกด — และเป็นข้อมูลที่ต้องมีจริง ๆ ไฟล์ไทม์ไลน์ทั้งฐานเปิดไม่ไหว
 *
 * ปล่อยให้เบราว์เซอร์ดาวน์โหลดเองผ่านลิงก์ ไม่ดึงเข้าหน่วยความจำก่อน —
 * เหตุผลเดียวกับ components/ExportButton.js
 */
export default function StockTimelineExport() {
  const [open, setOpen] = useState(false);
  const today = toISODate(new Date());
  const monthStart = today.slice(0, 8) + '01';
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(today);
  const [includeIdle, setIncludeIdle] = useState(false);
  /**
   * สองมุมมองจากข้อมูลชุดเดียวกัน
   *
   *   summary  วัตถุดิบละหนึ่งบรรทัด — ยกมา เข้า ออก ยกไป (ใช้ดูภาพรวมทั้งคลัง)
   *   timeline ทุกความเคลื่อนไหวเรียงตามเวลา (ใช้ตอนต้องไล่ว่าของหายไปไหน)
   *
   * ค่าเริ่มต้นเป็นสรุปรวม เพราะเป็นคำถามที่ถูกถามบ่อยกว่ามาก
   */
  const [mode, setMode] = useState('combined');

  const valid = Boolean(from && to) && from <= to;
  const type = mode === 'summary' ? 'catering_stock_summary' : 'catering_stock_timeline';
  const href =
    `/api/export?type=${type}&from=${from}&to=${to}` +
    (includeIdle ? '&idle=1' : '') +
    (mode === 'combined' ? '&combined=1' : '');

  return (
    <>
      <button className="btn btn-ghost btn-sm" onClick={() => setOpen(true)} title="ดาวน์โหลดไทม์ไลน์เป็น CSV">
        <Download size={15} /> ส่งออก CSV
      </button>

      {open ? (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4"
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[var(--color-surface)] shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 px-5 py-3.5 border-b border-[var(--color-line)]">
              <div>
                <h3 className="font-semibold">ส่งออกไทม์ไลน์คลังวัตถุดิบ</h3>
                <p className="text-xs text-[var(--color-ink-muted)]">
                  ของเข้า ของออก ออเดอร์ที่เบิกไป และยอดคงเหลือระหว่างทาง
                </p>
              </div>
              <button className="btn btn-ghost btn-sm px-2" onClick={() => setOpen(false)} aria-label="ปิด">
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-3">
              <div className="field mb-0">
                <span className="label">รูปแบบไฟล์</span>
                <div className="grid gap-2">
                  {[
                    {
                      key: 'combined',
                      title: 'รวม (แนะนำ)',
                      detail:
                        'วัตถุดิบละหนึ่งก้อน เรียงลงมาในหน้าเดียว — ขึ้นด้วยบรรทัดสรุป ตามด้วยไทม์ไลน์ของตัวเอง',
                    },
                    {
                      key: 'summary',
                      title: 'สรุปอย่างเดียว',
                      detail: 'วัตถุดิบละ 1 บรรทัด — ยกมา · เข้า · ออก · ยกไป (แยกคอลัมน์ครบ ใช้ทำ Pivot)',
                    },
                    {
                      key: 'timeline',
                      title: 'ไทม์ไลน์อย่างเดียว',
                      detail: 'ทุกรายการเข้า-ออก เรียงตามเวลา พร้อมล็อตและออเดอร์',
                    },
                  ].map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setMode(opt.key)}
                      className={`rounded-lg border px-3 py-2 text-start ${
                        mode === opt.key
                          ? 'border-[var(--color-brand)] bg-[var(--color-brand)]/5'
                          : 'border-[var(--color-line)]'
                      }`}
                    >
                      <span className="block text-sm font-medium">{opt.title}</span>
                      <span className="block text-xs text-[var(--color-ink-muted)]">{opt.detail}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="field mb-0">
                  <label className="label" htmlFor="tl-from">
                    ตั้งแต่วันที่
                  </label>
                  <input
                    id="tl-from"
                    type="date"
                    className="input"
                    value={from}
                    max={to}
                    onChange={(e) => setFrom(e.target.value)}
                  />
                </div>
                <div className="field mb-0">
                  <label className="label" htmlFor="tl-to">
                    ถึงวันที่
                  </label>
                  <input
                    id="tl-to"
                    type="date"
                    className="input"
                    value={to}
                    min={from}
                    onChange={(e) => setTo(e.target.value)}
                  />
                </div>
              </div>

              {/* ค่าเริ่มต้นเอาเฉพาะตัวที่ขยับจริง — เลือกวันเดียวแล้วได้วัตถุดิบ
                  ร้อยตัวที่มีแต่ยอดยกมา/ยกไปเท่ากัน หาของที่เคลื่อนไหวจริงไม่เจอ */}
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={includeIdle}
                  onChange={(e) => setIncludeIdle(e.target.checked)}
                />
                <span>
                  รวมวัตถุดิบที่ไม่มีความเคลื่อนไหวในช่วงนี้ด้วย
                  <span className="block text-xs text-[var(--color-ink-muted)]">
                    ได้เฉพาะยอดยกมา/ยกไป (เข้า-ออกเป็น 0) — ใช้ตอนทำงบคงเหลือทั้งคลัง
                  </span>
                </span>
              </label>

              <p className="hint">
                {mode === 'combined'
                  ? 'ไฟล์เดียวเห็นครบ — แต่ละวัตถุดิบขึ้นด้วยบรรทัด "■ สรุปรวม" แล้วตามด้วย ยอดยกมา → รายการเคลื่อนไหวตามเวลา → ยอดยกไป แล้วเว้นบรรทัดก่อนขึ้นตัวถัดไป'
                  : mode === 'summary'
                    ? 'หนึ่งบรรทัดต่อวัตถุดิบหนึ่งตัว — ยอดยกมา ของเข้า (รับเข้า · คืนจากออเดอร์ · ปรับเพิ่ม) ของออก (เบิกใช้ · ของเสีย · ปรับลด) และยอดยกไป พร้อมต้นทุนรับเข้าเฉลี่ยและออเดอร์ที่เบิกไป'
                    : 'แต่ละวัตถุดิบมีแถว ยอดยกมา ที่ต้นช่วง ตามด้วยรายการเคลื่อนไหวเรียงตามเวลา และปิดท้ายด้วย ยอดยกไป — ช่วงที่ไม่มีของเข้าเลยจะเห็นแต่รายการของออก'}
              </p>

              <div className="flex justify-end gap-2">
                <button className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>
                  ยกเลิก
                </button>
                <a
                  className={`btn btn-primary btn-sm ${valid ? '' : 'pointer-events-none opacity-50'}`}
                  href={href}
                  aria-disabled={!valid}
                  onClick={() => setOpen(false)}
                >
                  <Download size={15} /> ดาวน์โหลด CSV
                </a>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
