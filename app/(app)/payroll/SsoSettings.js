'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { ShieldCheck, LoaderCircle, Pencil } from 'lucide-react';
import { formatBaht } from '@/lib/thai';
import { socialSecurityOf, validateSsoConfig, legalSsoMax } from '@/lib/payroll';

/**
 * เกณฑ์ประกันสังคมของรอบนี้ — แก้ได้เฉพาะรอบที่ยังเปิด
 *
 * ค่าเก็บแยกรายรอบเพราะรัฐบาลปรับอัตราเป็นช่วง ๆ (เช่น ลดเหลือ 1–3% ช่วงโควิด)
 * แก้แล้วสลิปทุกใบในรอบถูกคิดใหม่ทันทีจากฝั่งเซิร์ฟเวอร์ — รอบที่ปิดไปแล้วไม่ถูกแตะ
 * ตัวเลขที่ส่งให้บัญชีย้อนหลังจึงไม่เปลี่ยนตาม
 */
export default function SsoSettings({ payroll, editable }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const legalMax = legalSsoMax(payroll.period);
  const [form, setForm] = useState(() => ({
    enabled: payroll.socialSecurityEnabled !== false,
    rate: String(Number(payroll.socialSecurityRate ?? 5)),
    min: String(Number(payroll.socialSecurityMin ?? 1650)),
    max: String(Number(payroll.socialSecurityMax ?? legalMax)),
  }));

  const current = {
    enabled: payroll.socialSecurityEnabled !== false,
    rate: Number(payroll.socialSecurityRate ?? 5),
    min: Number(payroll.socialSecurityMin ?? 1650),
    max: Number(payroll.socialSecurityMax ?? legalMax),
  };

  // เพดานที่หักได้จริงต่อเดือน — ตัวเลขที่คนถามถึงมากกว่าอัตราเปล่า ๆ
  const ceiling = socialSecurityOf(Number(form.max) || 0, {
    enabled: form.enabled,
    rate: Number(form.rate) || 0,
    min: Number(form.min) || 0,
    max: Number(form.max) || 0,
  });
  const currentCeiling = socialSecurityOf(current.max, current);
  // รอบที่สร้างก่อนปรับเพดานยังถูกตรึงไว้ที่ 15,000 — เตือนให้เห็น ไม่แก้เงียบ ๆ
  // เพราะการแก้เกณฑ์คือการคิดสลิปทั้งรอบใหม่ ต้องเป็นคนกดเอง
  const belowLegal = current.enabled && current.max < legalMax;

  async function save() {
    const invalid = validateSsoConfig({ rate: form.rate, min: form.min, max: form.max });
    if (invalid) {
      toast.error(invalid);
      return;
    }

    setBusy(true);
    try {
      const res = await fetch(`/api/payroll/${payroll.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'settings',
          socialSecurityEnabled: form.enabled,
          socialSecurityRate: Number(form.rate),
          socialSecurityMin: Number(form.min),
          socialSecurityMax: Number(form.max),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success(data.message ?? 'บันทึกเกณฑ์ประกันสังคมแล้ว');
      setOpen(false);
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <div className="card-body">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <ShieldCheck size={17} className="text-[var(--color-brand)] shrink-0 mt-0.5" />
            <div className="text-sm">
              <p className="font-medium">
                ประกันสังคมรอบนี้:{' '}
                {current.enabled ? (
                  <>
                    หัก <strong>{current.rate}%</strong> ของฐาน{' '}
                    {formatBaht(current.min, { decimals: 0, symbol: false })}–
                    {formatBaht(current.max, { decimals: 0, symbol: false })} บาท
                    <span className="text-[var(--color-ink-muted)]">
                      {' '}
                      (สูงสุด {formatBaht(currentCeiling, { decimals: 0 })}/เดือน)
                    </span>
                  </>
                ) : (
                  <span className="text-[var(--color-warn)]">ปิดการหักสำหรับรอบนี้</span>
                )}
              </p>
              <p className="text-xs text-[var(--color-ink-muted)] mt-0.5">
                ตั้งแยกรายเดือนได้ตามประกาศของรัฐบาล — ค่าที่ตั้งไว้มีผลเฉพาะรอบนี้
              </p>
              {belowLegal ? (
                <p className="text-xs text-[var(--color-warn)] mt-1">
                  ฐานสูงสุดของรอบนี้ต่ำกว่าที่กฎหมายกำหนดสำหรับเดือนนี้ (
                  {formatBaht(legalMax, { decimals: 0, symbol: false })} บาท · หักสูงสุด{' '}
                  {formatBaht(socialSecurityOf(legalMax, { ...current, max: legalMax }), { decimals: 0 })})
                  {editable ? ' — กด "แก้เกณฑ์" เพื่อปรับและคิดสลิปใหม่' : ''}
                </p>
              ) : null}
            </div>
          </div>

          {editable ? (
            <button className="btn btn-ghost btn-sm" onClick={() => setOpen((v) => !v)}>
              <Pencil size={14} /> {open ? 'ปิด' : 'แก้เกณฑ์'}
            </button>
          ) : null}
        </div>

        {open ? (
          <div className="mt-4 pt-4 border-t border-[var(--color-line)] space-y-4">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="checkbox"
                checked={form.enabled}
                onChange={(e) => setForm((f) => ({ ...f, enabled: e.target.checked }))}
              />
              หักประกันสังคมในรอบนี้
            </label>

            {form.enabled ? (
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="field mb-0">
                  <label className="label" htmlFor="sso-rate">
                    อัตรา (%)
                  </label>
                  <input
                    id="sso-rate"
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    className="input tnum text-end"
                    value={form.rate}
                    onChange={(e) => setForm((f) => ({ ...f, rate: e.target.value }))}
                  />
                  <p className="hint">ปกติ 5% · ช่วงมาตรการรัฐเคยลดเหลือ 1–3%</p>
                </div>
                <div className="field mb-0">
                  <label className="label" htmlFor="sso-min">
                    ฐานค่าจ้างขั้นต่ำ
                  </label>
                  <input
                    id="sso-min"
                    type="number"
                    min="0"
                    step="1"
                    className="input tnum text-end"
                    value={form.min}
                    onChange={(e) => setForm((f) => ({ ...f, min: e.target.value }))}
                  />
                  <p className="hint">เงินเดือนต่ำกว่านี้คิดจากฐานนี้</p>
                </div>
                <div className="field mb-0">
                  <label className="label" htmlFor="sso-max">
                    ฐานค่าจ้างสูงสุด
                  </label>
                  <input
                    id="sso-max"
                    type="number"
                    min="1"
                    step="1"
                    className="input tnum text-end"
                    value={form.max}
                    onChange={(e) => setForm((f) => ({ ...f, max: e.target.value }))}
                  />
                  <p className="hint">
                    ตามกฎหมายเดือนนี้ {formatBaht(legalMax, { decimals: 0, symbol: false })}
                    {Number(form.max) !== legalMax ? (
                      <button
                        type="button"
                        className="ms-1 text-[var(--color-brand)] underline"
                        onClick={() => setForm((f) => ({ ...f, max: String(legalMax) }))}
                      >
                        ใช้ค่านี้
                      </button>
                    ) : null}
                  </p>
                </div>
              </div>
            ) : null}

            {form.enabled ? (
              <p className="text-sm rounded-lg bg-[var(--color-surface-muted)] px-3 py-2.5">
                ด้วยเกณฑ์นี้ พนักงานจะถูกหักสูงสุด{' '}
                <strong className="tnum">{formatBaht(ceiling)}</strong> ต่อเดือน
              </p>
            ) : null}

            <div className="flex justify-end gap-2">
              <button className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>
                ยกเลิก
              </button>
              <button className="btn btn-primary btn-sm" onClick={save} disabled={busy}>
                {busy ? <LoaderCircle size={14} className="animate-spin" /> : null}
                บันทึกและคิดสลิปใหม่
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
