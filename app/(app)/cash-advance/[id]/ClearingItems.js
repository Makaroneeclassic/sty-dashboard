'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import {
  History,
  Pencil,
  Plus,
  Trash2,
  LoaderCircle,
  Sparkles,
  TriangleAlert,
  CircleCheck,
  CircleX,
} from 'lucide-react';
import { EXPENSE_CATEGORY, EVIDENCE_TYPES, resolveIndividual } from '@/lib/expense';
import IdCardUpload from '@/components/IdCardUpload';
import { validateItem, REVIEW_STATUS, validateReview } from '@/lib/advance';
import { formatBaht, formatDateTh, formatDateTimeTh, toISODate } from '@/lib/thai';
import { uploadToTarget } from '@/lib/upload-client';
import SlipViewer from '@/components/SlipViewer';
import PaymentEvidenceFields from '@/components/PaymentEvidenceFields';
import ReceiptUploader from '@/components/ReceiptUploader';
import WhtIssueButton from '@/components/WhtIssueButton';

const EMPTY = {
  category: 'other',
  // ค่าเริ่มต้น = บิลเงินสด ซึ่งเป็นกรณีที่พบบ่อยสุด (ดู EVIDENCE_TYPES ใน lib/expense.js)
  evidenceType: 'cash_receipt',
  // null = ยังไม่ได้แตะ ให้หมวดตัดสิน (ค่าจ้าง/พาร์ทไทม์ = บุคคลธรรมดา) — ดู resolveIndividual
  payeeIsIndividual: null,
  payeeCitizenId: '',
  payeeIdCardKey: null,
  payeeIdCardName: null,
  whtRate: '',
  whtAmount: '',
  whtBorneByCompany: false,
  title: '',
  amount: '',
  spentDate: '',
  vendorName: '',
  taxInvoiceNo: '',
  /** ไฟล์บิลทั้งชุด — บิลใบเดียวมีได้หลายหน้า/หลายรูป */
  receipts: [],
  /** รายการย่อยที่จ่าย ใช้แทนรูปบิลเมื่อร้านไม่ออกบิล (ดู cash_itemized) */
  cashItems: [],
  ocrAmount: '',
  note: '',
};

/**
 * บิลที่นำมาเคลียร์ — เพิ่มได้ทีละใบ (partial clearing)
 *
 * เมื่อแนบรูปบิล ระบบจะลองให้ AI อ่านยอด/วันที่/ชื่อร้านให้ก่อน แล้วเติมลงฟอร์ม
 * เป็นค่าตั้งต้น **ผู้ใช้ยังต้องตรวจและแก้เองได้เสมอ** ยอดที่ AI อ่านได้ถูกเก็บแยก
 * (ocrAmount) เพื่อให้ผู้ตรวจเห็นว่าคนกรอกตรงกับที่อ่านจากรูปหรือไม่
 *
 * ถ้า AI อ่านไม่ได้ก็ไม่เป็นไร — ฟอร์มยังกรอกมือได้ตามปกติ ไม่มีการบล็อก
 */
export default function ClearingItems({
  advanceId,
  items,
  editable,
  requestedAmount,
  spentAmount,
  canReview = false,
  canIssueWht = false,
  /** บริษัทเจ้าของเงินทดรอง — ไฟล์บิลเก็บใต้บริษัทนี้ ผู้ตรวจบิลของบริษัทนั้นจึงเปิดดูได้ */
  companyId = null,
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [form, setForm] = useState({ ...EMPTY, spentDate: toISODate(new Date()) });
  /** บิลที่กำลังเปิดดูในกล่องซ้อน — null = ไม่ได้เปิดอะไรอยู่ */
  const [peek, setPeek] = useState(null);
  /** บิลที่กำลังแก้อยู่ และบิลที่กางประวัติการแก้ไขอยู่ (เก็บเป็น id) */
  const [editingId, setEditingId] = useState(null);
  const [historyId, setHistoryId] = useState(null);
  /** บิลที่กางรายการย่อยอยู่ (บิลจ่ายสดที่ไม่มีไฟล์แนบ) */
  const [cashId, setCashId] = useState(null);
  /**
   * บิลที่กางแถบตรวจอยู่
   *
   * แถบตรวจในกล่องดูบิลใช้ได้เฉพาะบิลที่มีไฟล์ — บิลจ่ายสดที่ไม่มีบิล (หลักฐานคือ
   * รายการย่อย) และบิลใบรับรองที่ไม่ได้แนบอะไรเลย จึงไม่มีทางตรวจได้เลย
   * ปุ่มในคอลัมน์ผลตรวจทำให้ตรวจได้ทุกใบด้วยวิธีเดียวกัน
   */
  const [reviewId, setReviewId] = useState(null);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  /** จ่ายสดไม่มีบิล — ยอดมาจากผลรวมรายการย่อย ไม่ให้พิมพ์เอง */
  const itemised = Boolean(EVIDENCE_TYPES[form.evidenceType]?.requiresItems);

  async function readWithAi(file) {
    setReading(true);
    try {
      const res = await fetch('/api/cash-advance/ocr', {
        method: 'POST',
        headers: { 'content-type': file.type },
        body: file,
      });
      const data = await res.json();
      if (!res.ok) {
        toast(data.error ?? 'อ่านบิลอัตโนมัติไม่ได้ กรุณากรอกเอง', { icon: '✍️' });
        return;
      }
      const r = data.result;
      setForm((f) => ({
        ...f,
        // เติมเฉพาะช่องที่ยังว่าง ไม่ทับสิ่งที่ผู้ใช้พิมพ์ไปแล้ว
        amount: f.amount || (r.amount != null ? String(r.amount) : ''),
        ocrAmount: r.amount != null ? String(r.amount) : '',
        spentDate: r.date || f.spentDate,
        vendorName: f.vendorName || r.vendor || '',
        taxInvoiceNo: f.taxInvoiceNo || r.taxInvoiceNo || '',
      }));

      if (r.amount != null) {
        const sure = r.confidence == null || r.confidence >= 0.5;
        toast.success(
          sure
            ? `อ่านบิลได้ ${formatBaht(r.amount)} — ตรวจอีกครั้งก่อนบันทึก`
            : `อ่านได้ ${formatBaht(r.amount)} แต่รูปอ่านยาก กรุณาตรวจให้ดี`
        );
      } else {
        toast('อ่านยอดจากบิลไม่ได้ กรุณากรอกเอง', { icon: '✍️' });
      }
    } catch {
      // เงียบไว้ — การอ่านอัตโนมัติเป็นของแถม ไม่ใช่ขั้นตอนที่ขาดไม่ได้
    } finally {
      setReading(false);
    }
  }

  /**
   * ช่องแนบไฟล์ของหน้านี้ — เสียบเข้าไปใน PaymentEvidenceFields เป็น slot
   *
   * ป้ายกำกับและการบังคับแนบถูกตัดสินโดยชุดฟิลด์กลางตามชนิดหลักฐาน ที่นี่จึงเหลือ
   * แค่ตัวอัปโหลดกับการอ่านบิลด้วย AI ซึ่งเป็นของเฉพาะหน้าเงินทดรอง
   */
  function ReceiptSlot() {
    return (
      <ReceiptUploader
        companyId={companyId}
        receipts={form.receipts}
        onChange={(receipts) => setForm((f) => ({ ...f, receipts }))}
        onFirstFile={readWithAi}
        busy={busy}
        hint="เลือกได้หลายไฟล์พร้อมกัน · บิลหลายหน้าให้แนบเรียงตามหน้า · ระบบจะลองอ่านยอดเงินและวันที่จากไฟล์แรกให้อัตโนมัติ"
      />
    );
  }

  async function addItem(event) {
    event.preventDefault();
    // กติกา "ต้องแนบไฟล์ไหม" ดูจากไฟล์แรกของชุด — ตัวตรวจใช้ร่วมกับฝั่งเซิร์ฟเวอร์
    const payload = {
      ...form,
      payeeIsIndividual: resolveIndividual(form),
      receiptKey: form.receipts[0]?.fileKey ?? '',
    };
    const invalid = validateItem(payload);
    if (invalid) {
      toast.error(invalid);
      return;
    }

    setBusy(true);
    try {
      const res = await fetch(`/api/cash-advance/${advanceId}/items`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...payload, amount: Number(form.amount) }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกบิลไม่สำเร็จ');
        return;
      }
      toast.success('เพิ่มบิลแล้ว');
      setForm({ ...EMPTY, spentDate: toISODate(new Date()) });
      setOpen(false);
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  async function removeItem(itemId) {
    setBusy(true);
    try {
      const res = await fetch(`/api/cash-advance/${advanceId}/items?itemId=${itemId}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'ลบบิลไม่สำเร็จ');
        return;
      }
      toast.success('ลบบิลแล้ว');
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  const remaining = Number(requestedAmount) - Number(spentAmount);

  return (
    <div className="space-y-4">
      {items.length === 0 ? (
        <p className="text-sm text-[var(--color-ink-muted)]">
          ยังไม่ได้เพิ่มบิล — เพิ่มได้ทีละใบตามที่ใช้จ่ายจริง ไม่ต้องรอให้ครบทุกร้าน
        </p>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>วันที่</th>
                <th>รายการ</th>
                <th>หมวด</th>
                <th>ผู้ขาย</th>
                <th className="num">จำนวนเงิน</th>
                <th>บิล</th>
                <th>ผลตรวจ</th>
                {editable ? <th style={{ width: '3rem' }} /> : null}
              </tr>
            </thead>
            <tbody>
              {items.map((i) => {
                const mismatch =
                  i.ocrAmount != null && Math.abs(Number(i.ocrAmount) - Number(i.amount)) >= 0.01;
                // คืนเป็น array เพื่อแทรกแถวฟอร์มแก้ไข/ประวัติใต้แถวของบิลนั้น
                const review = REVIEW_STATUS[i.reviewStatus] ?? REVIEW_STATUS.pending;
                const rejected = i.reviewStatus === 'rejected';
                return [
                  <tr key={i.id} className={rejected ? 'ca-row-warn' : undefined}>
                    <td className="whitespace-nowrap text-xs">{formatDateTh(i.spentDate)}</td>
                    <td>
                      <span className="font-medium">{i.title}</span>
                      {i.taxInvoiceNo ? (
                        <span className="block text-xs text-[var(--color-ink-muted)]">
                          ใบกำกับภาษี {i.taxInvoiceNo}
                        </span>
                      ) : null}
                    </td>
                    <td>
                      <span className="badge badge-neutral">
                        {EXPENSE_CATEGORY[i.category]?.label ?? i.category}
                      </span>
                    </td>
                    <td className="text-xs">
                      {i.vendorName ?? '-'}
                      {Number(i.whtAmount ?? 0) > 0 ? (
                        <span className="block mt-1">
                          <span className="text-[var(--color-ink-muted)]">หัก ณ ที่จ่าย {formatBaht(i.whtAmount, { symbol: false })} · </span>
                          <WhtIssueButton source="advance_item" id={i.id} certificates={i.whtCerts ?? []} canIssue={canIssueWht} />
                        </span>
                      ) : null}
                    </td>
                    <td className="num tnum font-medium">
                      {formatBaht(i.amount)}
                      {mismatch ? (
                        <span
                          className="block text-xs text-[var(--color-warn)]"
                          title="ยอดที่คนกรอกไม่ตรงกับที่ AI อ่านได้จากรูปบิล"
                        >
                          AI อ่านได้ {formatBaht(i.ocrAmount, { symbol: false })}
                        </span>
                      ) : null}
                    </td>
                    <td>
                      {/* เปิดในกล่องซ้อนบนหน้าเดิม ไม่ใช่แท็บใหม่ — คนตรวจเงินต้องดูบิล
                          คู่กับตัวเลขในตาราง การเด้งออกไปอีกแท็บทำให้หลุดจากรายการ
                          ที่กำลังไล่อยู่ (กล่องมีปุ่มดาวน์โหลด ขยายเต็มจอ และปิด) */}
                      {/* บิลจ่ายสดไม่มีไฟล์ให้เปิด — รายการย่อยคือหลักฐานแทน จึงให้กาง
                          ดูในที่เดิมแทนการขึ้นขีดว่างซึ่งอ่านแล้วเหมือนไม่มีหลักฐานเลย */}
                      {i.cashItems?.length > 0 ? (
                        <button
                          type="button"
                          className="text-xs text-[var(--color-brand)] hover:underline"
                          onClick={() => setCashId(cashId === i.id ? null : i.id)}
                        >
                          {i.cashItems.length} รายการ
                        </button>
                      ) : i.receiptFiles?.length > 0 ? (
                        <button
                          type="button"
                          className="text-xs text-[var(--color-brand)] hover:underline"
                          onClick={() => setPeek(i)}
                        >
                          เปิดดู
                          {/* จำนวนหน้าเห็นได้ตั้งแต่ในตาราง — คนตรวจจะได้รู้ว่าบิลใบนี้
                              มีหลักฐานกี่แผ่นโดยไม่ต้องเปิดทีละใบ */}
                          {i.receiptFiles.length > 1 ? (
                            <span className="tnum"> ({i.receiptFiles.length})</span>
                          ) : null}
                        </button>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td>
                      {canReview ? (
                        <button
                          type="button"
                          className={`badge ${review.tone} hover:opacity-80`}
                          onClick={() => setReviewId(reviewId === i.id ? null : i.id)}
                          title="กดเพื่อบันทึกผลตรวจ"
                        >
                          {review.short}
                        </button>
                      ) : (
                        <span className={`badge ${review.tone}`}>{review.short}</span>
                      )}
                      {/* เหตุผลที่ไม่ผ่านต้องอยู่ในแถวเดียวกับบิล — ผู้เบิกจะได้รู้ทันที
                          ว่าต้องแก้อะไร ไม่ต้องเปิดดูบิลก่อนถึงจะเห็น */}
                      {rejected && i.reviewNote ? (
                        <span className="mt-0.5 block max-w-56 text-xs text-[var(--color-danger)]">
                          {i.reviewNote}
                        </span>
                      ) : null}
                      {i.reviewStatus === 'approved' && i.reviewedByName ? (
                        <span className="mt-0.5 block text-xs text-[var(--color-ink-muted)]">
                          {i.reviewedByName}
                        </span>
                      ) : null}
                    </td>
                    <td className="text-end whitespace-nowrap">
                      {/* ประวัติการแก้ไข — ขึ้นเฉพาะบิลที่เคยถูกแก้ ไม่งั้นทุกแถวมีปุ่มที่กดแล้วว่าง */}
                      {i.edits?.length > 0 ? (
                        <button
                          className="p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-brand)]"
                          onClick={() => setHistoryId(historyId === i.id ? null : i.id)}
                          title={`แก้ไขมาแล้ว ${i.edits.length} ครั้ง`}
                          aria-label="ดูประวัติการแก้ไข"
                        >
                          <History size={14} />
                        </button>
                      ) : null}
                      {editable ? (
                        <>
                          <button
                            className="p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-brand)]"
                            onClick={() => setEditingId(editingId === i.id ? null : i.id)}
                            disabled={busy}
                            aria-label="แก้ไขบิล"
                          >
                            <Pencil size={14} />
                          </button>
                          <button
                            className="p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
                            onClick={() => removeItem(i.id)}
                            disabled={busy}
                            aria-label="ลบบิล"
                          >
                            <Trash2 size={14} />
                          </button>
                        </>
                      ) : null}
                    </td>
                  </tr>,
                  editingId === i.id ? (
                    <tr key={`${i.id}-edit`}>
                      <td colSpan={99} className="bg-[var(--color-surface-muted)]">
                        <ItemEditForm
                          item={i}
                          advanceId={advanceId}
                          companyId={companyId}
                          onClose={() => setEditingId(null)}
                          onSaved={() => {
                            setEditingId(null);
                            router.refresh();
                          }}
                        />
                      </td>
                    </tr>
                  ) : null,
                  canReview && reviewId === i.id ? (
                    <tr key={`${i.id}-review`}>
                      <td colSpan={99} className="bg-[var(--color-surface-muted)]">
                        <div className="p-4">
                          <ReviewBar
                            item={i}
                            advanceId={advanceId}
                            onDone={() => {
                              setReviewId(null);
                              router.refresh();
                            }}
                          />
                        </div>
                      </td>
                    </tr>
                  ) : null,
                  cashId === i.id ? (
                    <tr key={`${i.id}-cash`}>
                      <td colSpan={99} className="bg-[var(--color-surface-muted)]">
                        <CashItemList
                          items={i.cashItems}
                          review={
                            canReview ? (
                              <ReviewBar
                                item={i}
                                advanceId={advanceId}
                                onDone={() => router.refresh()}
                              />
                            ) : null
                          }
                        />
                      </td>
                    </tr>
                  ) : null,
                  historyId === i.id ? (
                    <tr key={`${i.id}-history`}>
                      <td colSpan={99} className="bg-[var(--color-surface-muted)]">
                        <EditHistory edits={i.edits} />
                      </td>
                    </tr>
                  ) : null,
                ];
              })}
            </tbody>
          </table>
        </div>
      )}

      {items.length > 0 ? (
        <div className="flex justify-end">
          <dl className="w-72 space-y-1 text-sm">
            <Row label="ยอดที่เบิกไป" value={formatBaht(requestedAmount)} />
            <Row label="รวมบิลที่แนบ" value={formatBaht(spentAmount)} />
            <div className="divider" />
            <Row
              label={remaining >= 0 ? 'ยังเหลือ' : 'ใช้เกินไป'}
              value={
                <span
                  className={`font-semibold ${
                    Math.abs(remaining) < 0.01
                      ? 'text-[var(--color-ok)]'
                      : remaining > 0
                        ? 'text-[var(--color-warn)]'
                        : 'text-[var(--color-danger)]'
                  }`}
                >
                  {formatBaht(Math.abs(remaining))}
                </span>
              }
            />
          </dl>
        </div>
      ) : null}

      {editable && !open ? (
        <button className="btn btn-secondary btn-sm" onClick={() => setOpen(true)}>
          <Plus size={15} /> เพิ่มบิล
        </button>
      ) : null}

      {editable && open ? (
        <form onSubmit={addItem} className="rounded-lg border border-[var(--color-line)] p-4 space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold">บิลใบใหม่</p>
            {reading ? (
              <span className="inline-flex items-center gap-1.5 text-xs text-[var(--color-brand)]">
                <Sparkles size={13} className="animate-pulse" /> กำลังให้ AI อ่านบิล…
              </span>
            ) : null}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="field sm:col-span-2">
              <label className="label" htmlFor="ci-title">
                รายการ <span className="text-[var(--color-danger)]">*</span>
              </label>
              <input
                id="ci-title"
                className="input"
                placeholder="เช่น ผ้าคลุมโต๊ะและของตกแต่งฉาก"
                value={form.title}
                onChange={set('title')}
                required
              />
            </div>

            <div className="field">
              <label className="label" htmlFor="ci-category">
                หมวดค่าใช้จ่าย <span className="text-[var(--color-danger)]">*</span>
              </label>
              <select id="ci-category" className="select" value={form.category} onChange={set('category')}>
                {Object.entries(EXPENSE_CATEGORY).map(([k, c]) => (
                  <option key={k} value={k}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label className="label" htmlFor="ci-date">
                วันที่ในบิล <span className="text-[var(--color-danger)]">*</span>
              </label>
              <input
                id="ci-date"
                type="date"
                className="input"
                max={toISODate(new Date())}
                value={form.spentDate}
                onChange={set('spentDate')}
                required
              />
            </div>

            <div className="field">
              <label className="label" htmlFor="ci-amount">
                จำนวนเงิน (บาท) <span className="text-[var(--color-danger)]">*</span>
              </label>
              {/* ยอดคิดจากผลรวมรายการย่อยเมื่อเป็นการจ่ายสดไม่มีบิล — ล็อกไว้ให้เห็นชัด
                  ว่าตัวเลขนี้ไม่ได้พิมพ์เอง จะได้ไม่มีใครแก้แล้วงงว่าทำไมเด้งกลับ */}
              <input
                id="ci-amount"
                type="number"
                min="0.01"
                step="0.01"
                className="input tnum text-end"
                placeholder="0.00"
                value={form.amount}
                onChange={set('amount')}
                readOnly={itemised}
                required
              />
              {itemised ? <p className="hint">คิดจากผลรวมรายการที่จ่ายด้านล่าง</p> : null}
              {form.ocrAmount && Math.abs(Number(form.ocrAmount) - Number(form.amount || 0)) >= 0.01 ? (
                <p className="hint flex items-center gap-1 text-[var(--color-warn)]">
                  <TriangleAlert size={12} /> AI อ่านจากรูปได้ {formatBaht(Number(form.ocrAmount))}
                </p>
              ) : null}
            </div>

            <div className="field">
              <label className="label" htmlFor="ci-vendor">
                ชื่อร้าน / ผู้ขาย
              </label>
              <input id="ci-vendor" className="input" value={form.vendorName} onChange={set('vendorName')} />
            </div>

            {/* เลขที่ใบกำกับภาษีมีความหมายเฉพาะกับใบกำกับภาษีเต็มรูป — ชนิดอื่นไม่มีเลขนี้ */}
            {form.evidenceType === 'tax_invoice' ? (
              <div className="field sm:col-span-2">
                <label className="label" htmlFor="ci-tax">
                  เลขที่ใบกำกับภาษี
                </label>
                <input
                  id="ci-tax"
                  className="input"
                  placeholder="ฝ่ายบัญชีใช้ขอคืน VAT"
                  value={form.taxInvoiceNo}
                  onChange={set('taxInvoiceNo')}
                />
              </div>
            ) : null}

            {/* ชุดหลักฐานการจ่าย — ใช้ร่วมกับหน้าเบิกจ่าย (components/PaymentEvidenceFields.js) */}
            <PaymentEvidenceFields
              value={form}
              onChange={(patch) => setForm((f) => ({ ...f, ...patch }))}
              category={form.category}
              amount={Number(form.amount) || 0}
              fileSlot={<ReceiptSlot />}
              idCardSlot={
                <IdCardUpload
                  companyId={companyId}
                  value={{ key: form.payeeIdCardKey, name: form.payeeIdCardName }}
                  onChange={(v) => setForm((f) => ({ ...f, payeeIdCardKey: v.key, payeeIdCardName: v.name }))}
                />
              }
            />
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>
              ยกเลิก
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              {busy ? <LoaderCircle size={14} className="animate-spin" /> : null}
              เพิ่มบิล
            </button>
          </div>
        </form>
      ) : null}

      {peek ? (
        <SlipViewer
          files={peek.receiptFiles}
          label="บิลค่าใช้จ่าย"
          onClose={() => setPeek(null)}
          /* ปุ่มตรวจอยู่ในกล่องดูบิล — คนตรวจตัดสินใจตอนที่ยังเห็นรูปอยู่ตรงหน้า
             ไม่ต้องปิดรูปทิ้งก่อนแล้วไปหาแถวของมันในตารางอีกที */
          actions={
            canReview ? (
              <ReviewBar
                item={peek}
                advanceId={advanceId}
                onDone={(next) => {
                  setPeek((p) => (p ? { ...p, ...next } : p));
                  router.refresh();
                }}
              />
            ) : null
          }
        />
      ) : null}
    </div>
  );
}


/**
 * ฟอร์มแก้บิลที่บันทึกไปแล้ว — กางใต้แถวของบิลนั้น
 *
 * แก้ในที่เดิมแทนกล่องซ้อน เพราะคนแก้ต้องเห็นบิลใบอื่นในตารางไปด้วยเพื่อเทียบว่า
 * ยอดรวมยังตรงกับที่เบิกไปไหม — กล่องซ้อนจะบังตารางทั้งหมด
 *
 * ส่งเฉพาะช่องที่เปลี่ยน ฝั่งเซิร์ฟเวอร์เอาไปเทียบกับค่าเดิมแล้วบันทึกเป็นประวัติ
 */
function ItemEditForm({ item, advanceId, companyId = null, onClose, onSaved }) {
  const [busy, setBusy] = useState(false);
  const base = {
    title: item.title ?? '',
    category: item.category ?? 'other',
    amount: String(Number(item.amount ?? 0)),
    spentDate: String(item.spentDate ?? '').slice(0, 10),
    vendorName: item.vendorName ?? '',
    taxInvoiceNo: item.taxInvoiceNo ?? '',
    evidenceType: item.evidenceType ?? 'cash_receipt',
    note: item.note ?? '',
    payeeIsIndividual: Boolean(item.payeeIsIndividual),
    payeeCitizenId: item.payeeCitizenId ?? '',
    payeeIdCardKey: item.payeeIdCardKey ?? null,
    cashItems: item.cashItems ?? [],
    whtRate: item.whtRate == null ? '' : String(Number(item.whtRate)),
    whtAmount: '',
    whtBorneByCompany: Boolean(item.whtBorneByCompany),
  };
  const [form, setForm] = useState(base);
  /**
   * ชุดไฟล์ที่ต้องการให้เหลือหลังกดบันทึก — ลบในหน้าจอแล้วยังไม่หายจริงจนกว่าจะบันทึก
   * คนที่เผลอกดลบจึงกดยกเลิกหนีได้โดยไม่เสียหลักฐาน
   */
  const [receipts, setReceipts] = useState(() => item.receiptFiles ?? []);
  const [reason, setReason] = useState('');
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const itemised = Boolean(EVIDENCE_TYPES[form.evidenceType]?.requiresItems);

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch(`/api/cash-advance/${advanceId}/items`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          itemId: item.id,
          ...form,
          receipts: receipts.map((r) => ({
            id: r.id,
            fileKey: r.fileKey,
            fileName: r.fileName,
            mimeType: r.mimeType,
            sizeBytes: r.sizeBytes,
          })),
          receiptKey: receipts[0]?.fileKey ?? null,
          receiptName: receipts[0]?.fileName ?? null,
          reason,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success(data.message ?? 'บันทึกการแก้ไขแล้ว');
      onSaved();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="p-4 space-y-4">
      <p className="text-sm font-semibold">แก้ไขบิล</p>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="field sm:col-span-2">
          <label className="label">รายการ *</label>
          <input className="input" value={form.title} onChange={set('title')} required />
        </div>

        <div className="field">
          <label className="label">หมวดค่าใช้จ่าย *</label>
          <select className="select" value={form.category} onChange={set('category')}>
            {Object.entries(EXPENSE_CATEGORY).map(([k, c]) => (
              <option key={k} value={k}>
                {c.label}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label className="label">วันที่ในบิล *</label>
          <input
            type="date"
            className="input"
            max={toISODate(new Date())}
            value={form.spentDate}
            onChange={set('spentDate')}
            required
          />
        </div>

        <div className="field">
          <label className="label">
            {form.whtBorneByCompany ? 'ยอดที่ผู้รับได้ (บาท) *' : 'ยอดในบิล (บาท) *'}
          </label>
          <input
            type="number"
            min="0.01"
            step="0.01"
            className="input tnum text-end"
            value={form.amount}
            onChange={set('amount')}
            readOnly={itemised}
            required
          />
          {itemised ? <p className="hint">คิดจากผลรวมรายการที่จ่ายด้านล่าง</p> : null}
        </div>

        <div className="field">
          <label className="label">ชื่อร้าน / ผู้ขาย</label>
          <input className="input" value={form.vendorName} onChange={set('vendorName')} />
        </div>

        {form.evidenceType === 'tax_invoice' ? (
          <div className="field sm:col-span-2">
            <label className="label">เลขที่ใบกำกับภาษี</label>
            <input className="input" value={form.taxInvoiceNo} onChange={set('taxInvoiceNo')} />
          </div>
        ) : null}

        <PaymentEvidenceFields
          value={form}
          onChange={(patch) => setForm((f) => ({ ...f, ...patch }))}
          category={form.category}
          amount={Number(form.amount) || 0}
          idCardSlot={
            <IdCardUpload
              companyId={companyId}
              value={{ key: form.payeeIdCardKey, name: form.payeeIdCardKey ? 'สำเนาบัตรประชาชน' : null }}
              onChange={(v) => setForm((f) => ({ ...f, payeeIdCardKey: v.key }))}
            />
          }
          fileSlot={
            <ReceiptUploader
              companyId={companyId}
              receipts={receipts}
              onChange={setReceipts}
              busy={busy}
              addLabel="แนบไฟล์บิล"
              emptyText="ยังไม่มีไฟล์แนบ"
              hint="เพิ่มหน้าที่ขาดหรือลบไฟล์ที่แนบผิดได้ · การเปลี่ยนแปลงจะมีผลเมื่อกดบันทึก"
            />
          }
        />

        <div className="field sm:col-span-2">
          <label className="label">เหตุผลที่แก้ (ไม่บังคับ)</label>
          <input
            className="input"
            placeholder="เช่น กรอกยอดผิดหลัก · ลืมติ๊กหัก ณ ที่จ่าย"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
      </div>

      <div className="flex justify-end gap-2">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} disabled={busy}>
          ยกเลิก
        </button>
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
          {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} บันทึกการแก้ไข
        </button>
      </div>
    </form>
  );
}

/**
 * แถบตรวจบิล — อยู่ในกล่องดูบิล ใต้รูป
 *
 * ผ่าน = กดปุ่มเดียวจบ เพราะเป็นผลลัพธ์ที่เกิดบ่อยที่สุด ส่วนไม่ผ่านต้องพิมพ์เหตุผล
 * ก่อน — ผู้เบิกที่โดนตีกลับต้องรู้ว่าต้องแก้อะไร ไม่ใช่เห็นแค่ว่าไม่ผ่าน
 */
function ReviewBar({ item, advanceId, onDone }) {
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState(item.reviewNote ?? '');

  const current = REVIEW_STATUS[item.reviewStatus] ?? REVIEW_STATUS.pending;
  const problem = rejecting ? validateReview({ decision: 'rejected', note }) : null;

  async function send(decision) {
    setBusy(true);
    try {
      const res = await fetch(`/api/cash-advance/${advanceId}/items`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ itemId: item.id, decision, note }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกผลตรวจไม่สำเร็จ');
        return;
      }
      toast.success(data.message ?? 'บันทึกผลตรวจแล้ว');
      setRejecting(false);
      onDone?.({
        reviewStatus: decision,
        reviewNote: decision === 'rejected' ? note : null,
      });
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">ตรวจบิลนี้</span>
        <span className={`badge ${current.tone}`}>{current.label}</span>
        {item.reviewedByName ? (
          <span className="text-xs text-[var(--color-ink-muted)]">
            โดย {item.reviewedByName}
          </span>
        ) : null}

        <span className="ms-auto flex gap-2">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={busy}
            onClick={() => send('approved')}
          >
            <CircleCheck size={15} /> ตรวจผ่าน
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm text-[var(--color-danger)]"
            disabled={busy}
            onClick={() => setRejecting((v) => !v)}
          >
            <CircleX size={15} /> ไม่ผ่าน
          </button>
        </span>
      </div>

      {rejecting ? (
        <div className="space-y-2">
          <textarea
            className="textarea"
            rows={2}
            placeholder="เช่น รูปบิลเบลออ่านยอดไม่ออก · ยอดในบิลไม่ตรงกับที่กรอก · ไม่ใช่ค่าใช้จ่ายของงานนี้"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="flex items-center gap-2">
            <p className={`hint flex-1 ${problem ? 'text-[var(--color-danger)]' : ''}`}>
              {problem ?? 'ข้อความนี้จะขึ้นที่แถวของบิลให้ผู้เบิกเห็นว่าต้องแก้อะไร'}
            </p>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRejecting(false)}>
              ยกเลิก
            </button>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={busy || Boolean(problem)}
              onClick={() => send('rejected')}
            >
              {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} ยืนยันไม่ผ่าน
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * รายการย่อยของบิลที่จ่ายสดโดยไม่มีบิล — ทำหน้าที่แทนรูปบิล
 * คนตรวจต้องเห็นว่าเงินก้อนนี้แตกเป็นอะไรบ้าง ไม่ใช่เห็นแค่ยอดรวม
 */
function CashItemList({ items, review }) {
  const total = items.reduce((sum, r) => sum + (Number(r?.amount) || 0), 0);
  return (
    <div className="p-4">
      <p className="text-sm font-semibold mb-2">รายการที่จ่าย (จ่ายสด ไม่มีบิล)</p>
      <ol className="space-y-1 text-sm">
        {items.map((r, index) => (
          // eslint-disable-next-line react/no-array-index-key
          <li key={index} className="flex justify-between gap-4 max-w-md">
            <span>
              <span className="text-[var(--color-ink-muted)] tnum">{index + 1}.</span> {r.name}
            </span>
            <span className="tnum">{formatBaht(r.amount)}</span>
          </li>
        ))}
      </ol>
      <div className="divider max-w-md" />
      <p className="flex justify-between gap-4 max-w-md text-sm font-semibold">
        <span>รวม {items.length} รายการ</span>
        <span className="tnum">{formatBaht(total)}</span>
      </p>

      {/* ตรวจได้ตรงนี้เลย — รายการย่อยคือหลักฐานของบิลจ่ายสด เหมือนที่รูปบิลเป็น
          หลักฐานของบิลทั่วไป คนตรวจจึงควรตัดสินใจตอนที่ยังเห็นรายการอยู่ตรงหน้า */}
      {review ? <div className="mt-4 border-t border-[var(--color-line)] pt-3">{review}</div> : null}
    </div>
  );
}

/** ชื่อช่องแบบที่คนอ่านเข้าใจ — ประวัติที่โชว์ชื่อคอลัมน์ดิบ ๆ อ่านไม่รู้เรื่อง */
const FIELD_LABEL = {
  title: 'รายการ',
  category: 'หมวดค่าใช้จ่าย',
  amount: 'ยอดเงิน',
  spentDate: 'วันที่ในบิล',
  vendorName: 'ชื่อร้าน',
  taxInvoiceNo: 'เลขที่ใบกำกับภาษี',
  evidenceType: 'ประเภทหลักฐาน',
  note: 'หมายเหตุ',
  payeeIsIndividual: 'จ่ายบุคคลธรรมดา',
  payeeCitizenId: 'เลขบัตรประชาชน',
  payeeIdCardKey: 'สำเนาบัตรประชาชน',
  whtRate: 'อัตราหัก ณ ที่จ่าย',
  whtAmount: 'ยอดหัก ณ ที่จ่าย',
  whtBorneByCompany: 'บริษัทออกภาษีให้',
  receiptKey: 'ไฟล์แนบ',
  receiptName: 'ชื่อไฟล์แนบ',
  receipts: 'จำนวนไฟล์แนบ',
  cashItems: 'รายการที่จ่าย',
  reviewStatus: 'ผลตรวจบิล',
};

/** ประวัติการแก้ไขของบิลใบหนึ่ง — ใหม่สุดอยู่บน */
function EditHistory({ edits }) {
  return (
    <div className="p-4 space-y-3">
      <p className="text-sm font-semibold">ประวัติการแก้ไข ({edits.length} ครั้ง)</p>
      <ol className="space-y-2.5">
        {edits.map((e) => (
          <li key={e.id} className="text-sm">
            <p className="text-xs text-[var(--color-ink-muted)]">
              {formatDateTimeTh(e.createdAt)} · {e.actorName ?? 'ไม่ทราบผู้แก้'}
              {e.reason ? ` · ${e.reason}` : ''}
            </p>
            <ul className="ms-4 mt-0.5 list-disc space-y-0.5">
              {Object.entries(e.changes ?? {}).map(([field, c]) => (
                <li key={field}>
                  {FIELD_LABEL[field] ?? field}:{' '}
                  <span className="text-[var(--color-ink-muted)] line-through">
                    {display(field, c.from)}
                  </span>{' '}
                  → <span className="font-medium">{display(field, c.to)}</span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** ค่าที่อ่านง่ายในประวัติ — ยอดเงินใส่คอมม่า หมวดแปลเป็นชื่อไทย */
function display(field, value) {
  if (value == null || value === '') return '(ว่าง)';
  if (field === 'amount' || field === 'whtAmount') return formatBaht(Number(value), { symbol: false });
  if (field === 'category') return EXPENSE_CATEGORY[value]?.label ?? value;
  // ไฟล์เก็บเป็น storage key — โชว์แค่ว่าแนบหรือยัง ไม่ใช่ path ยาว ๆ
  if (field === 'payeeIdCardKey') return 'แนบแล้ว';
  if (field === 'payeeIsIndividual' || field === 'whtBorneByCompany') {
    return String(value) === 'true' ? 'ใช่' : 'ไม่';
  }
  return String(value);
}

function Row({ label, value }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-[var(--color-ink-muted)]">{label}</dt>
      <dd className="tnum">{value}</dd>
    </div>
  );
}
