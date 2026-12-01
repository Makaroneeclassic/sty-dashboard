'use client';

import { useState } from 'react';
import toast from 'react-hot-toast';
import { CircleCheck, LoaderCircle, PackagePlus, Sparkles, TriangleAlert, X } from 'lucide-react';
import { formatBaht, toISODate } from '@/lib/thai';

const PLACEHOLDER = `ไข่ไก่ 10ฟอง 35บาท
ชะอม 10กรัม 35บาท
หมูสับ 1 กก. 180 บาท`;

const CONFIDENCE = {
  exact: { label: 'ตรงแน่นอน', tone: 'badge-ok' },
  likely: { label: 'น่าจะตรง', tone: 'badge-brand' },
  maybe: { label: 'ไม่ค่อยแน่ใจ', tone: 'badge-warn' },
};

/**
 * เพิ่มวัตถุดิบเข้าคลังทีละหลายรายการ จากข้อความที่พิมพ์บรรทัดต่อบรรทัด
 *
 * เดิมต้องกดเพิ่มทีละชิ้น: เลือกวัตถุดิบ → กรอกจำนวน → กรอกราคาต่อหน่วย → บันทึก
 * แล้ววนใหม่ ซึ่งคนกลับจากตลาดพร้อมใบเสร็จยี่สิบรายการทำไม่ไหว จึงไม่มีใครบันทึก
 * แล้วยอดในคลังกับของจริงห่างกันขึ้นเรื่อย ๆ
 *
 * สองขั้นเสมอ: พิมพ์ → ตรวจสิ่งที่ระบบเข้าใจ → กดยืนยัน
 * ขั้นตรวจตัดไม่ได้ เพราะการจับคู่ผิดรายการทำให้ต้นทุนของสองรายการเพี้ยนพร้อมกัน
 * โดยไม่มีอะไรฟ้อง
 */
export default function BulkMaterialDialog({ onClose, onDone }) {
  const [step, setStep] = useState('input');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState([]);
  const [categories, setCategories] = useState([]);
  const [units, setUnits] = useState([]);
  const [ai, setAi] = useState(null);
  const [receivedDate, setReceivedDate] = useState(() => toISODate(new Date()));
  const [expiryDate, setExpiryDate] = useState('');

  async function analyze() {
    if (!text.trim()) {
      toast.error('พิมพ์รายการวัตถุดิบก่อน อย่างน้อยหนึ่งบรรทัด');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/catering/materials/bulk', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'analyze', text }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? `อ่านรายการไม่สำเร็จ (HTTP ${res.status})`);
        return;
      }
      setLines(data.lines ?? []);
      setCategories(data.categories ?? []);
      setUnits(data.units ?? []);
      setAi(data.ai ?? null);
      setStep('confirm');
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  /** แก้ค่าของบรรทัดเดียว — หน้ายืนยันแก้ได้ทุกช่องก่อนบันทึก */
  const patch = (index, next) =>
    setLines((prev) => prev.map((l) => (l.index === index ? { ...l, ...next } : l)));

  const ready = lines.filter((l) => l.ok && l.include !== false);

  async function commit() {
    if (ready.length === 0) {
      toast.error('ยังไม่มีรายการที่จะบันทึก');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/catering/materials/bulk', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'commit',
          receivedDate,
          expiryDate: expiryDate || null,
          lines: ready.map((l) => ({
            raw: l.raw,
            name: l.name,
            quantity: l.quantity,
            unitCost: l.unitCost,
            materialId: l.match?.id ?? null,
            newName: l.suggestion?.name,
            baseUnit: l.suggestion?.baseUnit,
            categoryId: l.suggestion?.categoryId ?? null,
            isPerishable: l.suggestion?.isPerishable !== false,
          })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }

      if (data.failed?.length) {
        toast.error(`${data.message} — ${data.failed.map((f) => `${f.name}: ${f.error}`).join(' · ')}`, {
          duration: 8000,
        });
      } else {
        toast.success(data.message ?? 'เพิ่มเข้าคลังแล้ว');
      }
      onDone?.();
      onClose();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  const totalValue = ready.reduce((s, l) => s + Number(l.totalPrice ?? 0), 0);
  const newCount = ready.filter((l) => !l.match).length;

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
      <div
        className="w-full max-w-4xl max-h-[90dvh] flex flex-col rounded-2xl bg-[var(--color-surface)] shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 px-5 py-3.5 border-b border-[var(--color-line)]">
          <PackagePlus size={17} className="text-[var(--color-brand)] shrink-0" />
          <div className="min-w-0 flex-1">
            <h3 className="font-semibold">เพิ่มวัตถุดิบหลายรายการ</h3>
            <p className="text-xs text-[var(--color-ink-muted)]">
              {step === 'input'
                ? 'พิมพ์บรรทัดละหนึ่งรายการ ระบบจะจับคู่กับของที่มีในคลังให้'
                : 'ตรวจสิ่งที่ระบบเข้าใจก่อนกดบันทึก แก้ได้ทุกช่อง'}
            </p>
          </div>
          <button className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>

        {/* ---------- ขั้นพิมพ์ ---------- */}
        {step === 'input' ? (
          <div className="p-5 space-y-3 overflow-auto">
            <div className="field mb-0">
              <label className="label" htmlFor="bulk-text">
                รายการวัตถุดิบ (บรรทัดละหนึ่งรายการ)
              </label>
              <textarea
                id="bulk-text"
                className="textarea font-mono text-sm"
                rows={10}
                placeholder={PLACEHOLDER}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
              <p className="hint">
                รูปแบบ: <strong>ชื่อ จำนวนหน่วย ราคารวม</strong> — ระบบหารราคาต่อหน่วยให้เอง
                <br />
                หน่วยที่รู้จัก: กรัม · กก. · มล. · ลิตร · ฟอง/ชิ้น/ลูก/ใบ · ถุง/ขวด/กล่อง/แพ็ค
              </p>
            </div>

            <div className="flex justify-end gap-2">
              <button className="btn btn-ghost" onClick={onClose} disabled={busy}>
                ยกเลิก
              </button>
              <button className="btn btn-primary" onClick={analyze} disabled={busy}>
                {busy ? <LoaderCircle size={15} className="animate-spin" /> : <Sparkles size={15} />}
                {busy ? 'กำลังอ่านรายการ…' : 'อ่านรายการและจับคู่'}
              </button>
            </div>
          </div>
        ) : (
          /* ---------- ขั้นยืนยัน ---------- */
          <>
            <div className="flex-1 overflow-auto p-5 space-y-3">
              {ai && !ai.used ? (
                <p className="flex items-start gap-2 rounded-lg border border-[var(--color-warn)] px-3 py-2 text-sm">
                  <TriangleAlert size={15} className="text-[var(--color-warn)] shrink-0 mt-0.5" />
                  <span>
                    ยังไม่ได้ใช้ผู้ช่วย AI จับคู่ — ใช้การเทียบชื่อแบบธรรมดาแทน
                    ซึ่งจับของที่เรียกคนละชื่อไม่ได้ กรุณาตรวจการจับคู่ให้ละเอียดขึ้น
                    {ai.error ? <span className="block text-xs mt-0.5">({ai.error})</span> : null}
                  </span>
                </p>
              ) : null}

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="field mb-0">
                  <label className="label">วันที่รับของ</label>
                  <input
                    type="date"
                    className="input"
                    value={receivedDate}
                    onChange={(e) => setReceivedDate(e.target.value)}
                  />
                </div>
                <div className="field mb-0">
                  <label className="label">วันหมดอายุ (ใช้กับทุกรายการในรอบนี้)</label>
                  <input
                    type="date"
                    className="input"
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(e.target.value)}
                  />
                  <p className="hint">ของสดต้องมีวันหมดอายุ ไม่งั้นระบบเรียงลำดับใช้ก่อน–หลังไม่ได้</p>
                </div>
              </div>

              <ul className="space-y-2">
                {lines.map((l) => (
                  <li
                    key={l.index}
                    className={`rounded-xl border p-3 ${
                      !l.ok
                        ? 'border-[var(--color-danger)] bg-[var(--color-danger-soft)]'
                        : l.include === false
                          ? 'border-[var(--color-line)] opacity-50'
                          : 'border-[var(--color-line)]'
                    }`}
                  >
                    {!l.ok ? (
                      <p className="text-sm">
                        <span className="font-mono">{l.raw}</span>
                        <span className="block text-xs text-[var(--color-danger)]">
                          {l.reason} — แก้ข้อความแล้วกดอ่านใหม่ หรือข้ามบรรทัดนี้ไป
                        </span>
                      </p>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="checkbox"
                            checked={l.include !== false}
                            onChange={(e) => patch(l.index, { include: e.target.checked })}
                            aria-label={`รวม ${l.name}`}
                          />
                          <span className="font-medium">{l.name}</span>
                          <span className="text-sm tnum text-[var(--color-ink-muted)]">
                            {l.quantity} {l.unitWord ?? l.unit ?? ''} · {formatBaht(l.totalPrice)} ·{' '}
                            <strong>{formatBaht(l.unitCost)}/หน่วย</strong>
                          </span>

                          {l.match ? (
                            <span className={`badge ${CONFIDENCE[l.confidence]?.tone ?? 'badge-neutral'}`}>
                              {CONFIDENCE[l.confidence]?.label ?? 'จับคู่ได้'} · {l.match.name}
                            </span>
                          ) : (
                            <span className="badge badge-warn">สร้างใหม่</span>
                          )}
                        </div>

                        {l.reason ? (
                          <p className="mt-1 text-xs text-[var(--color-ink-muted)]">{l.reason}</p>
                        ) : null}

                        {/* เตือนเมื่อหน่วยที่พิมพ์ไม่ตรงกับหน่วยฐาน — ระบบไม่แปลงให้เอง
                            เพราะเดาผิดทำให้ตัวเลขคลาดเป็นพันเท่า */}
                        {l.unitMismatch ? (
                          <p className="mt-1 flex items-start gap-1.5 text-xs text-[var(--color-warn)]">
                            <TriangleAlert size={13} className="shrink-0 mt-0.5" />
                            หน่วยที่พิมพ์ ({l.unitWord}) ไม่ตรงกับหน่วยของ {l.match.name} ({l.match.baseUnit})
                            — ตรวจจำนวนกับราคาต่อหน่วยอีกครั้งก่อนบันทึก
                          </p>
                        ) : null}

                        {/* ของใหม่ — แก้ชื่อ หน่วย หมวด ได้ก่อนสร้าง */}
                        {!l.match && l.suggestion ? (
                          <div className="mt-2 grid gap-2 sm:grid-cols-3">
                            <div className="field mb-0">
                              <label className="label">ชื่อวัตถุดิบใหม่</label>
                              <input
                                className="input"
                                value={l.suggestion.name}
                                onChange={(e) =>
                                  patch(l.index, { suggestion: { ...l.suggestion, name: e.target.value } })
                                }
                              />
                            </div>
                            <div className="field mb-0">
                              <label className="label">หน่วยนับ</label>
                              <select
                                className="select"
                                value={l.suggestion.baseUnit}
                                onChange={(e) =>
                                  patch(l.index, { suggestion: { ...l.suggestion, baseUnit: e.target.value } })
                                }
                              >
                                {units.map((u) => (
                                  <option key={u} value={u}>
                                    {u}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className="field mb-0">
                              <label className="label">หมวดหมู่</label>
                              <select
                                className="select"
                                value={l.suggestion.categoryId ?? ''}
                                onChange={(e) =>
                                  patch(l.index, {
                                    suggestion: {
                                      ...l.suggestion,
                                      categoryId: e.target.value ? Number(e.target.value) : null,
                                    },
                                  })
                                }
                              >
                                <option value="">— ไม่ระบุ —</option>
                                {categories.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <label className="sm:col-span-3 flex items-center gap-2 text-sm">
                              <input
                                type="checkbox"
                                checked={l.suggestion.isPerishable !== false}
                                onChange={(e) =>
                                  patch(l.index, {
                                    suggestion: { ...l.suggestion, isPerishable: e.target.checked },
                                  })
                                }
                              />
                              เป็นของสด (ต้องระบุวันหมดอายุตอนรับเข้า)
                            </label>
                          </div>
                        ) : null}
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex flex-wrap items-center gap-2 px-5 py-3 border-t border-[var(--color-line)]">
              <span className="text-sm me-auto">
                จะบันทึก <strong>{ready.length}</strong> รายการ · มูลค่ารวม{' '}
                <strong className="tnum">{formatBaht(totalValue)}</strong>
                {newCount > 0 ? (
                  <span className="block text-xs text-[var(--color-ink-muted)]">
                    ในนี้เป็นวัตถุดิบใหม่ {newCount} รายการ — ระบบจะสร้างให้พร้อมตั้งรหัสอัตโนมัติ
                  </span>
                ) : null}
              </span>
              <button className="btn btn-ghost" onClick={() => setStep('input')} disabled={busy}>
                กลับไปแก้ข้อความ
              </button>
              <button className="btn btn-primary" onClick={commit} disabled={busy || ready.length === 0}>
                {busy ? <LoaderCircle size={15} className="animate-spin" /> : <CircleCheck size={15} />}
                ยืนยันเพิ่มเข้าคลัง
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
