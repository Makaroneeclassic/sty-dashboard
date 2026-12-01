'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { LoaderCircle, Sparkles, TriangleAlert, X } from 'lucide-react';
import { AI_DRAFT_DOC_TYPES, QUOTATION_PROMPT_EXAMPLE } from '@/lib/ai/quotation';
import { BUSINESS_LINES } from '@/lib/business-line';
import { formatBaht } from '@/lib/thai';

const VAT_LABEL = {
  none: 'ไม่มี VAT',
  exclusive: 'ราคายังไม่รวม VAT (บวกเพิ่ม)',
  inclusive: 'ราคารวม VAT แล้ว',
};

/**
 * ผู้ช่วย AI สำหรับสร้างเอกสารขาย (ใบเสนอราคา · ใบแจ้งหนี้)
 *
 * สองขั้นเสมอ: ให้ AI ร่าง → คนตรวจแล้วกดสร้าง ไม่มีทางลัดที่สร้างเอกสารทันที
 * เพราะราคาที่ AI อ่านผิดหนึ่งหลักคือใบเสนอราคาที่ผิดจริงในมือลูกค้า
 *
 * เอกสารถูกสร้างเป็น "ร่าง" เสมอ แม้ผู้ใช้จะตรวจแล้ว — การส่งให้ลูกค้าเป็นอีก
 * ปุ่มหนึ่งในหน้าเอกสาร คนจึงมีโอกาสดูเอกสารจริงอีกครั้งก่อนส่งออกไป
 */
export default function AiQuotationButton() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState('');
  /**
   * ชนิดเอกสารที่จะให้ร่าง — ไม่มีค่าเริ่มต้นโดยตั้งใจ
   *
   * ถ้าติ๊กใบเสนอราคาไว้ให้ คนที่ตั้งใจทำใบแจ้งหนี้จะกดผ่านไปโดยไม่ทันสังเกต
   * แล้วได้เอกสารผิดชนิดที่ต้องมาลบทีหลัง — บังคับให้เลือกเองก่อนกดร่าง
   */
  const [docType, setDocType] = useState(null);
  const [draft, setDraft] = useState(null);
  const [warnings, setWarnings] = useState([]);
  const [busy, setBusy] = useState(false);

  function close() {
    setOpen(false);
    setDraft(null);
    setWarnings([]);
    setDocType(null);
  }

  async function generate() {
    if (!prompt.trim() || !docType || busy) return;
    setBusy(true);
    try {
      const res = await fetch('/api/sales/ai-draft', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt, docType }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'ร่างเอกสารไม่สำเร็จ');
        return;
      }
      setDraft(data.draft);
      setWarnings(data.warnings ?? []);
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  async function create() {
    if (!draft || busy) return;
    setBusy(true);
    try {
      const today = new Date();
      /**
       * ตัวเลขวันเดียวกันแต่คนละความหมาย: ใบเสนอราคาคือ "ยืนราคาถึงวันไหน"
       * ส่วนใบแจ้งหนี้คือ "ครบกำหนดชำระวันไหน" — คนละคอลัมน์ในฐานข้อมูล
       */
      const dueOn = draft.validDays
        ? new Date(today.getTime() + draft.validDays * 86_400_000).toISOString().slice(0, 10)
        : null;
      const isQuotation = docType === 'quotation';

      const res = await fetch('/api/sales', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          docType,
          status: 'draft',
          companyId: draft.companyId,
          customerName: draft.customerName,
          customerPhone: draft.customerPhone,
          customerAddress: draft.customerAddress,
          customerTaxId: draft.customerTaxId,
          contactPerson: draft.contactPerson,
          issueDate: today.toISOString().slice(0, 10),
          ...(isQuotation ? { validUntil: dueOn } : { dueDate: dueOn }),
          items: draft.items,
          businessLine: draft.businessLine,
          vatMode: draft.vatMode,
          vatRate: draft.vatRate,
          depositPercent: draft.depositPercent,
          withholdingRate: draft.withholdingRate,
          terms: draft.terms,
          notes: draft.notes,
          internalNotes: draft.internalNotes,
          sourceSystem: 'ai',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'สร้างเอกสารไม่สำเร็จ');
        return;
      }
      toast.success(`สร้างร่าง ${data.document.docNumber} แล้ว`);
      close();
      router.push(`/sales/${data.document.id}`);
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  const setItem = (index, key) => (e) =>
    setDraft((d) => ({
      ...d,
      items: d.items.map((item, i) =>
        i === index ? { ...item, [key]: key === 'name' || key === 'unitLabel' ? e.target.value : Number(e.target.value) } : item
      ),
    }));

  const subtotal = (draft?.items ?? []).reduce((sum, i) => sum + Number(i.quantity) * Number(i.unitPrice), 0);

  return (
    <>
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(true)}>
        <Sparkles size={15} /> ให้ AI ช่วยร่าง
      </button>

      {open ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={close}>
          <div
            className="w-full max-w-3xl max-h-[88dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--color-line)] bg-[var(--color-surface)]">
              <div>
                <h3 className="font-semibold flex items-center gap-1.5">
                  <Sparkles size={16} className="text-[var(--color-brand)]" /> ผู้ช่วยสร้างเอกสารขาย
                </h3>
                <p className="text-xs text-[var(--color-ink-muted)]">
                  พิมพ์รายละเอียดงานเป็นภาษาพูด แล้วตรวจร่างก่อนสร้างเอกสารจริง
                </p>
              </div>
              <button className="btn btn-ghost btn-sm px-2" onClick={close} aria-label="ปิด">
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {/* เลือกชนิดเอกสารก่อน — ไม่ติ๊กไว้ให้ ต้องกดเอง (ดูเหตุผลที่ state) */}
              <div className="field">
                <label className="label">จะให้ร่างเอกสารอะไร *</label>
                <div className="flex flex-wrap gap-2">
                  {Object.entries(AI_DRAFT_DOC_TYPES).map(([key, t]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setDocType(key)}
                      className={`flex-1 min-w-44 text-start rounded-lg border p-2.5 transition-colors ${
                        docType === key
                          ? 'border-[var(--color-brand)] bg-[var(--color-brand-soft)]'
                          : 'border-[var(--color-line)] hover:border-[var(--color-brand)]'
                      }`}
                    >
                      <span
                        className={`block text-sm font-medium ${
                          docType === key ? 'text-[var(--color-brand)]' : ''
                        }`}
                      >
                        {t.label}
                      </span>
                      <span className="block text-xs text-[var(--color-ink-muted)]">{t.hint}</span>
                    </button>
                  ))}
                </div>
                {!docType ? <p className="hint">เลือกก่อนถึงจะกดให้ AI ร่างได้</p> : null}
              </div>

              <div className="field">
                <label className="label" htmlFor="ai-quotation-prompt">
                  รายละเอียดงาน
                </label>
                <textarea
                  id="ai-quotation-prompt"
                  className="textarea font-normal"
                  rows={9}
                  placeholder={QUOTATION_PROMPT_EXAMPLE}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                />
                <p className="hint">
                  บอกให้ครบว่า ออกในนามบริษัทไหน · ลูกค้าเป็นใคร · มีรายการอะไรราคาเท่าไร · เงื่อนไขชำระเงิน ·
                  AI จะวิเคราะห์ให้เองว่าเป็นงานของธุรกิจไหนใน 4 สาย
                </p>
                <p className="hint">
                  ไม่ต้องพิมพ์เรื่อง VAT — ระบบใช้ค่าภาษีที่ตั้งไว้ในโปรไฟล์บริษัทนั้นให้เอง ·
                  บรรทัด &ldquo;หมายเหตุ&rdquo; ลูกค้าเห็นบนเอกสาร ส่วน &ldquo;บันทึกภายใน&rdquo; เห็นเฉพาะพนักงาน
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  className="btn btn-primary btn-sm"
                  onClick={generate}
                  disabled={busy || !prompt.trim() || !docType}
                  title={!docType ? 'เลือกก่อนว่าจะร่างใบเสนอราคาหรือใบแจ้งหนี้' : undefined}
                >
                  {busy && !draft ? <LoaderCircle size={14} className="animate-spin" /> : <Sparkles size={14} />}
                  {draft
                    ? 'ร่างใหม่อีกครั้ง'
                    : `ให้ AI ร่าง${docType ? AI_DRAFT_DOC_TYPES[docType].label : 'ให้'}`}
                </button>
                {prompt.trim() ? null : (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setPrompt(QUOTATION_PROMPT_EXAMPLE)}
                  >
                    ใส่ตัวอย่างให้ดู
                  </button>
                )}
              </div>

              {draft ? (
                <div className="space-y-4 border-t border-[var(--color-line)] pt-4">
                  {warnings.length > 0 ? (
                    <div className="rounded-xl border border-[var(--color-warn)]/30 bg-[var(--color-warn-soft)] p-3">
                      <p className="flex items-center gap-1.5 text-sm font-medium text-[var(--color-warn)]">
                        <TriangleAlert size={15} /> ตรวจก่อนสร้าง
                      </p>
                      <ul className="mt-1 ms-5 list-disc text-xs text-[var(--color-ink-soft)] space-y-0.5">
                        {warnings.map((w) => (
                          <li key={w}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  {/* ---- สายธุรกิจ ----
                       ตัดสินว่าใบนี้จะถูกหยิบไปเปิดงานในโมดูลไหนได้ จึงต้องให้คนยืนยัน
                       ก่อนสร้าง ไม่ใช่ปล่อยให้ AI ตัดสินคนเดียว */}
                  <Field
                    label="สายธุรกิจของงานนี้"
                    className="sm:col-span-2"
                  >
                    <div className="flex flex-wrap gap-1.5">
                      {Object.values(BUSINESS_LINES).map((line) => (
                        <button
                          key={line.key}
                          type="button"
                          className={`btn btn-sm ${draft.businessLine === line.key ? 'btn-primary' : 'btn-ghost'}`}
                          onClick={() => setDraft({ ...draft, businessLine: line.key })}
                        >
                          {line.short}
                        </button>
                      ))}
                      <button
                        type="button"
                        className={`btn btn-sm ${draft.businessLine ? 'btn-ghost' : 'btn-primary'}`}
                        onClick={() => setDraft({ ...draft, businessLine: null })}
                      >
                        ยังไม่ระบุ
                      </button>
                    </div>
                    <p className="hint">
                      {draft.businessLine
                        ? `ใบนี้จะขึ้นในรายการเปิดงานของ${BUSINESS_LINES[draft.businessLine]?.label}เท่านั้น`
                        : 'ยังไม่ระบุ = ทุกโมดูลหยิบไปเปิดงานได้ ซึ่งเสี่ยงเปิดผิดธุรกิจ'}
                      {draft.businessLineSource === 'ai'
                        ? ' · AI วิเคราะห์จากรายการในใบ'
                        : draft.businessLineSource === 'keyword'
                          ? ` · เดาจากคำว่า “${(draft.businessLineMatched ?? []).join('”, “')}”`
                          : ''}
                    </p>
                  </Field>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="ชื่อลูกค้า">
                      <input
                        className="input"
                        value={draft.customerName}
                        onChange={(e) => setDraft({ ...draft, customerName: e.target.value })}
                      />
                    </Field>
                    <Field label="เบอร์โทร">
                      <input
                        className="input"
                        value={draft.customerPhone ?? ''}
                        onChange={(e) => setDraft({ ...draft, customerPhone: e.target.value })}
                      />
                    </Field>
                    <Field label="ที่อยู่" className="sm:col-span-2">
                      <input
                        className="input"
                        value={draft.customerAddress ?? ''}
                        onChange={(e) => setDraft({ ...draft, customerAddress: e.target.value })}
                      />
                    </Field>
                  </div>

                  {/**
                   * จอเล็ก: การ์ดต่อหนึ่งรายการ · จอใหญ่: ตาราง
                   *
                   * ตารางห้าคอลัมน์บนจอ 360px บีบช่อง "รายการ" (ซึ่งไม่ได้ตั้งความกว้างขั้นต่ำ)
                   * จนแคบกว่าตัวอักษรหนึ่งตัว — ผู้ใช้จึงมองไม่เห็นชื่อรายการที่ AI ร่างมาเลย
                   * และแก้ไม่ได้ ทั้งที่นี่คือขั้นตอนที่ต้องตรวจก่อนบันทึก
                   */}
                  <div className="space-y-3 sm:hidden">
                    {draft.items.map((item, index) => (
                      <div key={index} className="rounded-lg border border-[var(--color-line)] p-3 space-y-2">
                        <p className="text-xs font-medium text-[var(--color-ink-muted)]">
                          รายการที่ {index + 1}
                        </p>
                        <div className="field mb-0">
                          <label className="label">ชื่อรายการ</label>
                          <input className="input" value={item.name} onChange={setItem(index, 'name')} />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div className="field mb-0">
                            <label className="label">จำนวน</label>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              className="input tnum"
                              value={item.quantity}
                              onChange={setItem(index, 'quantity')}
                            />
                          </div>
                          <div className="field mb-0">
                            <label className="label">หน่วยนับ</label>
                            <input className="input" value={item.unitLabel} onChange={setItem(index, 'unitLabel')} />
                          </div>
                          <div className="field mb-0 col-span-2">
                            <label className="label">ราคา/หน่วย</label>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              className="input tnum"
                              value={item.unitPrice}
                              onChange={setItem(index, 'unitPrice')}
                            />
                          </div>
                        </div>
                        <p className="flex items-baseline justify-between text-sm border-t border-[var(--color-line)] pt-2">
                          <span className="text-[var(--color-ink-muted)]">รวมรายการนี้</span>
                          <span className="tnum font-semibold">
                            {formatBaht(Number(item.quantity) * Number(item.unitPrice), { symbol: false })}
                          </span>
                        </p>
                      </div>
                    ))}
                  </div>

                  <div className="table-wrap hidden sm:block">
                    <table className="table">
                      <thead>
                        <tr>
                          <th style={{ minWidth: '12rem' }}>รายการ</th>
                          <th className="num" style={{ minWidth: '5.5rem' }}>จำนวน</th>
                          <th style={{ minWidth: '6rem' }}>หน่วย</th>
                          <th className="num" style={{ minWidth: '8rem' }}>ราคา/หน่วย</th>
                          <th className="num" style={{ minWidth: '8rem' }}>รวม</th>
                        </tr>
                      </thead>
                      <tbody>
                        {draft.items.map((item, index) => (
                          <tr key={index}>
                            <td>
                              <input className="input" value={item.name} onChange={setItem(index, 'name')} />
                            </td>
                            <td>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                className="input tnum text-end"
                                value={item.quantity}
                                onChange={setItem(index, 'quantity')}
                              />
                            </td>
                            <td>
                              <input className="input" value={item.unitLabel} onChange={setItem(index, 'unitLabel')} />
                            </td>
                            <td>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                className="input tnum text-end"
                                value={item.unitPrice}
                                onChange={setItem(index, 'unitPrice')}
                              />
                            </td>
                            <td className="num tnum">
                              {formatBaht(Number(item.quantity) * Number(item.unitPrice), { symbol: false })}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                    <span className="text-[var(--color-ink-muted)]">
                      {draft.companyCode ? `${draft.companyCode} · ` : ''}
                      {VAT_LABEL[draft.vatMode] ?? '-'}
                      {draft.vatMode !== 'none' ? ` ${Number(draft.vatRate)}%` : ''}
                      {/* บอกที่มาของค่าภาษี คนตรวจจะได้รู้ว่าต้องไปแก้ที่โปรไฟล์บริษัท
                          ไม่ใช่พิมพ์สั่ง AI ใหม่ ถ้าตัวเลขไม่ใช่อย่างที่ต้องการ */}
                      {draft.vatFromCompany ? ' (ตามค่าตั้งต้นของบริษัท)' : ' (ตามที่ระบุในคำสั่ง)'}
                      {draft.withholdingRate ? ` · หัก ณ ที่จ่าย ${Number(draft.withholdingRate)}%` : ''}
                      {draft.depositPercent ? ` · มัดจำ ${draft.depositPercent}%` : ''}
                      {draft.validDays ? ` · ยืนราคา ${draft.validDays} วัน` : ''}
                    </span>
                    <span className="tnum">
                      รวมก่อนภาษี <span className="font-semibold">{formatBaht(subtotal)}</span>
                    </span>
                  </div>

                  {draft.terms ? (
                    <Field label="เงื่อนไข">
                      <textarea
                        className="textarea"
                        rows={2}
                        value={draft.terms}
                        onChange={(e) => setDraft({ ...draft, terms: e.target.value })}
                      />
                    </Field>
                  ) : null}

                  {/* แยกสองช่องให้เห็นตอนตรวจ — ความผิดพลาดที่แพงที่สุดของฟีเจอร์นี้
                      คือบันทึกภายในหลุดไปอยู่บนเอกสารที่ส่งให้ลูกค้า */}
                  {draft.notes ? (
                    <Field label="หมายเหตุ (ลูกค้าเห็นบนเอกสาร)">
                      <textarea
                        className="textarea"
                        rows={2}
                        value={draft.notes}
                        onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                      />
                    </Field>
                  ) : null}

                  {draft.internalNotes ? (
                    <Field label="บันทึกภายใน (ลูกค้าไม่เห็น)">
                      <textarea
                        className="textarea"
                        rows={2}
                        value={draft.internalNotes}
                        onChange={(e) => setDraft({ ...draft, internalNotes: e.target.value })}
                      />
                    </Field>
                  ) : null}

                  <div className="flex justify-end gap-2">
                    <button className="btn btn-ghost btn-sm" onClick={close}>
                      ยกเลิก
                    </button>
                    <button
                      className="btn btn-primary btn-sm"
                      onClick={create}
                      disabled={busy || !draft.customerName?.trim() || draft.items.length === 0}
                    >
                      {busy ? <LoaderCircle size={14} className="animate-spin" /> : null}
                      สร้างเป็นร่าง{docType ? AI_DRAFT_DOC_TYPES[docType].label : 'เอกสาร'}
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

function Field({ label, className = '', children }) {
  return (
    <div className={`field ${className}`}>
      <label className="label">{label}</label>
      {children}
    </div>
  );
}
