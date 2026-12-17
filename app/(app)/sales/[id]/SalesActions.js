'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import toast from 'react-hot-toast';
import { Ban, BadgeCheck, Check, Copy, FileCheck, FileCode, FileText, Link2, Link2Off, LoaderCircle, Mail, PenLine, Receipt, Send, ShoppingBasket, TriangleAlert, X } from 'lucide-react';
import { AUTO_APPROVE_LIMIT, autoApprovable, EXEC_SIGNATURE_DOC_TYPES, executiveSignatureGate, requiresExecutiveSignature } from '@/lib/sales-approval';
import { SALES_DOC_TYPES, CUSTOMER_SIGN } from '@/lib/tax';
import { BUSINESS_LINES } from '@/lib/business-line';
import { formatDateTimeTh } from '@/lib/thai';
import { SALES_ISSUE_VIA_POS, posFromQuotation, posBillable } from '@/lib/pos';

/**
 * ปุ่มดำเนินการบนเอกสารขาย
 *
 * ปุ่ม "แชร์ลิงก์ให้ลูกค้าเซ็น" คืน URL กลับมาครั้งเดียวตอนสร้าง เพราะฐานข้อมูล
 * เก็บแค่ sha256 ของ token — ถ้าปิดหน้าไปโดยไม่ได้คัดลอก ต้องกดสร้างลิงก์ใหม่
 * ซึ่งจะทำให้ลิงก์เดิมใช้ไม่ได้ทันที นั่นคือพฤติกรรมที่ต้องการ ไม่ใช่ข้อจำกัด
 */
export default function SalesActions({
  id,
  docType,
  status,
  shareEnabled,
  accepted,
  vatRegistered,
  netPayable,
  grandTotal,
  canIssue,
  canShare,
  canVoid,
  convertedTo,
  businessLine,
  canEdit,
  useDigitalSignature,
  hasCompanySignature,
  approvalEnabled,
  internalSignedAt,
  internalSignerName,
  internalSignerNote = null,
  stockPosted = false,
  canApprove = false,
  serviceDate = null,
  jobServiceDate = null,
  recognition = null,
  unlinkedCount = 0,
  itemCount = 0,
  canSell = false,
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(null);
  const [shareUrl, setShareUrl] = useState(null);
  const [digitalSign, setDigitalSign] = useState(Boolean(useDigitalSignature));
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [confirmForm, setConfirmForm] = useState({ acceptedByName: '', channel: 'โทรศัพท์', note: '' });
  const [emailing, setEmailing] = useState(false);
  const [line, setLine] = useState(businessLine ?? null);
  const [service, setService] = useState(serviceDate ? String(serviceDate).slice(0, 10) : '');

  const isQuotation = docType === 'quotation';
  /**
   * ส่งให้ลูกค้าเซ็นได้ไหม — ใบเสนอราคา (ยืนยันสั่งซื้อ) · ใบแจ้งหนี้ (รับวางบิล) ·
   * ใบเสร็จ/ใบกำกับภาษี (รับเอกสาร) กติกาเดียวกับฝั่งเซิร์ฟเวอร์ (CUSTOMER_SIGN ใน lib/tax)
   */
  const canSign = Boolean(CUSTOMER_SIGN[docType]);
  const finished = status === 'cancelled' || status === 'converted';

  /**
   * ออกใบเสร็จจากใบนี้ได้ไหม
   *
   * ใบเสนอราคา — ลูกค้ายืนยันแล้ว (เดิม)
   * ใบแจ้งหนี้  — เก็บเงินครบแล้ว ใบเสร็จคือหลักฐานว่าได้รับเงิน จะออกก่อนไม่ได้
   *
   * ทั้งสองอย่างออกได้ครั้งเดียว — ใบเสร็จสองใบต่อเงินก้อนเดียวทำให้ยอดซ้ำ
   */
  const canConvert =
    canIssue &&
    convertedTo.length === 0 &&
    status !== 'cancelled' &&
    (isQuotation ? accepted : docType === 'invoice' && status === 'paid');

  /**
   * ใบใหญ่ต้องให้ผู้บริหารเซ็นจริง — อ่านกติกาจาก lib/sales-approval.js ตัวเดียว
   * กับที่ฝั่งเซิร์ฟเวอร์ใช้ ปุ่มที่เห็นจึงตรงกับสิ่งที่ทำได้จริงเสมอ
   */
  const docShape = {
    docType,
    status,
    stockPosted,
    acceptedAt: accepted ? true : null,
    grandTotal: Number(grandTotal ?? 0),
    internalSignedAt,
  };
  const needsExec = requiresExecutiveSignature(docShape);
  const execGate = executiveSignatureGate(docShape, 'ทำขั้นตอนนี้');
  const execBlocked = !execGate.ok;
  /** ใบนี้ใช้ระบบอนุมัติ (ใบเสนอราคา · ใบแจ้งหนี้ที่ไม่ได้มาจาก POS) แทนการติ๊กลายเซ็นเอง */
  const approvalDoc = EXEC_SIGNATURE_DOC_TYPES.includes(docType) && !stockPosted;
  /** เปิดบิลใบเสร็จต่อที่ POS — ใบเสนอราคา และใบแจ้งหนี้ที่ยังไม่ตัดสต็อก */
  const viaPos = posBillable({ docType, stockPosted });
  const liveConverted = convertedTo.filter((c) => c.status !== 'cancelled');

  async function act(action, extra = {}) {
    setBusy(action);
    try {
      const res = await fetch(`/api/sales/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, ...extra }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'ดำเนินการไม่สำเร็จ');
        return null;
      }
      return data;
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function share() {
    const data = await act('share');
    if (!data?.url) return;
    setShareUrl(data.url);
    try {
      await navigator.clipboard.writeText(data.url);
      toast.success('สร้างลิงก์และคัดลอกแล้ว — ส่งให้ลูกค้าได้เลย');
    } catch {
      toast.success('สร้างลิงก์แล้ว — กดคัดลอกด้านล่าง');
    }
    router.refresh();
  }

  /** ติ๊ก/ปลดลายเซ็นดิจิทัล — สลับให้เห็นทันที ถ้าเซิร์ฟเวอร์ปฏิเสธค่อยย้อนกลับ */
  async function toggleDigitalSignature(next) {
    setDigitalSign(next);
    const data = await act('digitalSignature', { use: next });
    if (!data) {
      setDigitalSign(!next);
      return;
    }
    toast.success(data.message ?? 'บันทึกแล้ว');
    router.refresh();
  }

  async function approve() {
    if (!confirm('อนุมัติใบนี้และประทับลายเซ็นผู้มีอำนาจของบริษัท?')) return;
    const data = await act('approve');
    if (data) {
      toast.success(data.message ?? 'อนุมัติแล้ว');
      router.refresh();
    }
  }

  async function toInvoice() {
    if (!confirm('ออกใบแจ้งหนี้จากใบเสนอราคานี้? (ยังไม่ตัดสต็อก — ตัดตอนเปิดบิลใบเสร็จที่ POS)')) return;
    const data = await act('toInvoice');
    if (data?.document) {
      toast.success(`ออกใบแจ้งหนี้เลขที่ ${data.document.docNumber} แล้ว`);
      router.push(`/sales/${data.document.id}`);
      router.refresh();
    }
  }

  async function convert() {
    const targetType = vatRegistered ? 'receipt_tax_invoice' : 'receipt';
    const sourceLabel = SALES_DOC_TYPES[docType]?.labelTh ?? 'เอกสาร';
    if (!confirm(`ออก "${SALES_DOC_TYPES[targetType].labelTh}" จาก${sourceLabel}ใบนี้?`)) return;
    const data = await act('convert', { targetType });
    if (data?.document) {
      toast.success(`ออก${SALES_DOC_TYPES[targetType].labelTh}เลขที่ ${data.document.docNumber} แล้ว`);
      router.push(`/sales/${data.document.id}`);
      router.refresh();
    }
  }

  return (
    <div className="space-y-3">
      {emailing ? (
        <EmailDialog id={id} docType={docType} onClose={() => setEmailing(false)} onSent={() => router.refresh()} />
      ) : null}

      {/* ---- วันรับรู้รายได้ (เกณฑ์คงค้าง) ----
           รายงานนับใบนี้เป็นรายได้เดือนที่ให้บริการ ไม่ใช่เดือนที่ได้เงิน — บอกให้เห็นว่านับเดือนไหน
           และให้ระบุวันให้บริการเองได้สำหรับใบที่ไม่ได้ผูกงาน */}
      {recognition ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-[var(--color-ink-muted)]">รับรู้รายได้:</span>
          <span className="font-medium">{recognition.dateLabel}</span>
          <span className="text-xs text-[var(--color-ink-muted)]">({recognition.basisLabel})</span>
          {canEdit ? (
            <span className="inline-flex items-center gap-1.5">
              <label className="text-xs text-[var(--color-ink-muted)]" htmlFor="sd-service">
                วันที่ให้บริการ
              </label>
              <input
                id="sd-service"
                type="date"
                className="input h-8 py-0 w-40"
                /* ยังไม่ได้กรอกเอง = ใช้วันของทริป/งานที่เปิดจากใบนี้ */
                value={service || jobServiceDate || ''}
                disabled={busy === 'setServiceDate'}
                onChange={async (e) => {
                  const next = e.target.value;
                  setService(next);
                  if (await act('setServiceDate', { serviceDate: next || null })) {
                    toast.success(next ? 'บันทึกวันที่ให้บริการแล้ว' : 'ล้างวันที่ให้บริการแล้ว — ใช้วันงาน/วันที่ออกแทน');
                    router.refresh();
                  }
                }}
              />
              {!service && jobServiceDate ? (
                <span className="text-xs text-[var(--color-ink-muted)]">ตามทริป/งานที่เปิดจากใบนี้</span>
              ) : null}
            </span>
          ) : null}
        </div>
      ) : null}

      {/* ---- สายธุรกิจ ----
           เปลี่ยนได้ตลอดแม้ใบจะออกเลขไปแล้ว — ไม่กระทบตัวเลขบนเอกสาร
           มีผลแค่ว่าใบนี้ขึ้นในรายการเปิดงานของโมดูลไหน */}
      {canIssue ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-[var(--color-ink-muted)]">สายธุรกิจ:</span>
          <select
            className="select h-8 py-0 w-56"
            value={line ?? ''}
            disabled={busy === 'setBusinessLine'}
            onChange={async (e) => {
              const next = e.target.value || null;
              setLine(next);
              if (await act('setBusinessLine', { businessLine: next })) {
                toast.success(next ? `ตั้งเป็นงาน${BUSINESS_LINES[next]?.short}แล้ว` : 'ล้างสายธุรกิจแล้ว');
                router.refresh();
              }
            }}
          >
            <option value="">ยังไม่ระบุ (ทุกโมดูลหยิบไปเปิดงานได้)</option>
            {Object.values(BUSINESS_LINES).map((b) => (
              <option key={b.key} value={b.key}>
                {b.label}
              </option>
            ))}
          </select>
          {line ? (
            <span className="text-xs text-[var(--color-ink-muted)]">
              เปิดงานได้เฉพาะที่ {BUSINESS_LINES[line]?.short}
            </span>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {canIssue && status === 'draft' ? (
          <button
            className="btn btn-primary btn-sm"
            onClick={async () => { if (await act('send')) { toast.success('ทำเครื่องหมายว่าส่งแล้ว'); router.refresh(); } }}
            disabled={Boolean(busy) || execBlocked}
            title={execBlocked ? execGate.reason : undefined}
          >
            {busy === 'send' ? <LoaderCircle size={15} className="animate-spin" /> : <Send size={15} />}
            ทำเครื่องหมายว่าส่งแล้ว
          </button>
        ) : null}

        {/* ยืนยันแทนลูกค้า — ของจริงลูกค้าตอบตกลงทางโทรศัพท์หรือแชทเป็นส่วนใหญ่
            ถ้าไม่มีปุ่มนี้ ใบที่ตกลงกันแล้วจะค้างเป็น "ส่งแล้ว" และเก็บเงินไม่ได้ */}
        {isQuotation && canIssue && !finished && !accepted ? (
          <button
            className="btn btn-primary btn-sm"
            onClick={() => setConfirming((v) => !v)}
            disabled={Boolean(busy) || execBlocked}
            title={execBlocked ? execGate.reason : undefined}
          >
            <FileCheck size={15} /> ยืนยันใบเสนอราคา
          </button>
        ) : null}

        {canShare && !finished ? (
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => setEmailing(true)}
            disabled={Boolean(busy) || execBlocked}
            title={execBlocked ? execGate.reason : undefined}
          >
            <Mail size={15} /> ส่งอีเมลให้ลูกค้า
          </button>
        ) : null}

        {/* e-Tax ออกได้เฉพาะเอกสารภาษีของบริษัทที่จด VAT — เซิร์ฟเวอร์ตรวจซ้ำอีกชั้น */}
        {canIssue && vatRegistered && docType !== 'quotation' ? (
          <a className="btn btn-ghost btn-sm" href={`/api/sales/${id}/etax`} title="ไฟล์ XML สำหรับนำส่งกรมสรรพากร">
            <FileCode size={15} /> ไฟล์ e-Tax (XML)
          </a>
        ) : null}

        {canSign && canShare && !finished && !accepted ? (
          <button
            className="btn btn-primary btn-sm"
            onClick={share}
            disabled={Boolean(busy) || execBlocked}
            title={execBlocked ? execGate.reason : undefined}
          >
            {busy === 'share' ? <LoaderCircle size={15} className="animate-spin" /> : <Link2 size={15} />}
            {shareEnabled
              ? 'สร้างลิงก์ใหม่'
              : isQuotation
                ? 'แชร์ลิงก์ให้ลูกค้าเซ็น'
                : docType === 'invoice'
                  ? 'แชร์ลิงก์ให้ลูกค้าเซ็นรับวางบิล'
                  : 'แชร์ลิงก์ให้ลูกค้าเซ็นรับเอกสาร'}
          </button>
        ) : null}

        {canSign && canShare && shareEnabled ? (
          <button
            className="btn btn-ghost btn-sm"
            onClick={async () => { if (await act('unshare')) { toast.success('ปิดลิงก์แล้ว'); setShareUrl(null); router.refresh(); } }}
            disabled={Boolean(busy)}
          >
            <Link2Off size={15} /> ปิดลิงก์
          </button>
        ) : null}

        {/* ร้านที่ออกบิลที่ POS: ใบเสนอราคาเปิดบิลต่อใน POS (ตัดสต็อก) แทนการแปลงตรงนี้ */}
        {/* ใบเสนอราคา → ใบแจ้งหนี้ (ลูกค้ายืนยันแล้ว) — ใบแจ้งหนี้ไม่ตัดสต็อก ตัดตอนออกใบเสร็จที่ POS */}
        {isQuotation && canIssue && accepted && liveConverted.length === 0 && status !== 'cancelled' ? (
          <button className="btn btn-secondary btn-sm" onClick={toInvoice} disabled={Boolean(busy)}>
            {busy === 'toInvoice' ? <LoaderCircle size={15} className="animate-spin" /> : <FileText size={15} />}
            ออกใบแจ้งหนี้
          </button>
        ) : null}

        {viaPos && canSell && liveConverted.length === 0 && status !== 'cancelled' ? (
          <span className="inline-flex flex-col">
            <Link href={posFromQuotation(id)} className="btn btn-primary btn-sm">
              <ShoppingBasket size={15} /> เปิดบิลใน POS
            </Link>
            {unlinkedCount > 0 ? (
              <span className="text-[11px] text-[var(--color-warn)] mt-1">
                {unlinkedCount === itemCount ? 'ยังไม่มีรายการที่ผูกสินค้า' : `${unlinkedCount} รายการยังไม่ได้ผูกสินค้า`} — จะต้องยิง/ค้นเพิ่มใน POS
              </span>
            ) : null}
          </span>
        ) : null}

        {canConvert && !viaPos ? (
          <button className="btn btn-primary btn-sm" onClick={convert} disabled={Boolean(busy)}>
            {busy === 'convert' ? <LoaderCircle size={15} className="animate-spin" /> : <Receipt size={15} />}
            แปลงเป็น{vatRegistered ? 'ใบเสร็จ/ใบกำกับภาษี' : 'ใบเสร็จรับเงิน'}
          </button>
        ) : null}

        {!isQuotation && canIssue && status !== 'paid' && status !== 'cancelled' ? (
          <button
            className="btn btn-primary btn-sm"
            onClick={async () => {
              if (!confirm(`บันทึกว่าได้รับชำระครบ ${netPayable.toLocaleString('th-TH')} บาทแล้ว?`)) return;
              if (await act('markPaid', { paidAmount: netPayable })) {
                toast.success('บันทึกการชำระแล้ว');
                router.refresh();
              }
            }}
            disabled={Boolean(busy)}
          >
            {busy === 'markPaid' ? <LoaderCircle size={15} className="animate-spin" /> : <Check size={15} />}
            บันทึกว่าชำระครบแล้ว
          </button>
        ) : null}

        {canVoid && status !== 'cancelled' ? (
          <button className="btn btn-ghost btn-sm text-[var(--color-danger)]" onClick={() => setCancelling((v) => !v)}>
            <Ban size={15} /> ยกเลิกเอกสาร
          </button>
        ) : null}

        {convertedTo.length > 0 ? (
          <span className="text-sm text-[var(--color-ink-soft)]">
            {SALES_ISSUE_VIA_POS && viaPos ? 'ออกต่อเป็น' : 'แปลงเป็น'}{' '}
            {convertedTo.map((c) => (
              <Link key={c.id} href={`/sales/${c.id}`} className="text-[var(--color-brand)] ms-1">
                {c.docNumber}
              </Link>
            ))}{' '}
            แล้ว
          </span>
        ) : null}
      </div>

      {/* ---- อนุมัติ (ใบเสนอราคา · ใบแจ้งหนี้) ----
           ยอดไม่เกิน AUTO_APPROVE_LIMIT ระบบอนุมัติให้เอง (lib/sales-auto-approve.js) เกินนั้นเจ้าของ/ผู้บริหารต้องกดอนุมัติ
           อนุมัติแล้วระบบประทับลายเซ็นผู้มีอำนาจของบริษัทให้เอง (lib/sales-approval.js) */}
      {approvalDoc && status !== 'cancelled' ? (
        <div className="card">
          <div className="card-body space-y-3">
            <p className="text-sm font-semibold flex items-center gap-2">
              <BadgeCheck size={15} /> การอนุมัติ
            </p>

            {internalSignedAt ? (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="badge badge-ok">อนุมัติแล้ว</span>
                <span>
                  {internalSignerNote || internalSignerName} · {formatDateTimeTh(internalSignedAt)}
                </span>
                {canApprove && !finished && !(needsExec && autoApprovable(docShape)) ? (
                  <button
                    className="btn btn-ghost btn-sm text-[var(--color-danger)]"
                    disabled={Boolean(busy)}
                    onClick={async () => {
                      if (!confirm('ยกเลิกการอนุมัติ? ลายเซ็นจะหายจากเอกสาร และต้องอนุมัติใหม่ก่อนส่งลูกค้า')) return;
                      const data = await act('clearInternalSignature');
                      if (data) {
                        toast.success('ยกเลิกการอนุมัติแล้ว');
                        router.refresh();
                      }
                    }}
                  >
                    ยกเลิกการอนุมัติ
                  </button>
                ) : null}
              </div>
            ) : (
              <>
                {needsExec ? (
                  <p className="flex items-start gap-2 text-sm rounded-lg border border-[var(--color-warn)]/40 bg-[var(--color-warn-soft)] p-2.5 text-[var(--color-warn)]">
                    <TriangleAlert size={15} className="shrink-0 mt-0.5" />
                    <span>
                      รออนุมัติ — ยังพิมพ์ บันทึก JPG ส่งอีเมล หรือแชร์ลิงก์ให้ลูกค้าไม่ได้
                      <span className="block text-xs mt-0.5">
                        {autoApprovable(docShape)
                          ? `ยอดไม่เกิน ${AUTO_APPROVE_LIMIT.toLocaleString('th-TH')} บาท ระบบจะอนุมัติให้เองเมื่อบริษัทอัปโหลดลายเซ็นผู้มีอำนาจแล้ว (หน้า “ข้อมูลบริษัท + VAT”)`
                          : canApprove
                            ? `ยอดเกิน ${AUTO_APPROVE_LIMIT.toLocaleString('th-TH')} บาท — ตรวจรายการและราคาแล้วกด “อนุมัติ” ลายเซ็นผู้มีอำนาจของบริษัทจะขึ้นบนเอกสารทันที`
                            : `ยอดเกิน ${AUTO_APPROVE_LIMIT.toLocaleString('th-TH')} บาท — ให้เจ้าของหรือผู้บริหารเปิดใบนี้แล้วกด “อนุมัติ”`}
                      </span>
                    </span>
                  </p>
                ) : null}
                {canApprove ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      className="btn btn-primary btn-sm"
                      onClick={approve}
                      disabled={Boolean(busy) || !hasCompanySignature}
                    >
                      {busy === 'approve' ? <LoaderCircle size={15} className="animate-spin" /> : <BadgeCheck size={15} />}
                      อนุมัติ
                    </button>
                    {!hasCompanySignature ? (
                      <span className="text-xs text-[var(--color-danger)]">
                        ยังไม่ได้อัปโหลดลายเซ็นผู้มีอำนาจ — ตั้งได้ที่หน้า “ข้อมูลบริษัท + VAT” แถบหัวเอกสาร
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </>
            )}

            {/* ลิงก์ให้ผู้บริหารเซ็นแบบเดิมที่ยังเปิดค้างอยู่ — ปิดได้ */}
            {approvalEnabled && canApprove ? (
              <button
                className="btn btn-ghost btn-sm"
                disabled={Boolean(busy)}
                onClick={async () => {
                  if (await act('revokeApprovalLink')) {
                    toast.success('ปิดลิงก์แล้ว');
                    router.refresh();
                  }
                }}
              >
                <Link2Off size={15} /> ปิดลิงก์ให้ผู้บริหารเซ็นที่ค้างอยู่
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* ---- ลายเซ็นดิจิทัล (ใบเสร็จ · ใบกำกับภาษี · ใบลดหนี้ · บิลขายเชื่อจาก POS) ----
           ใบพวกนี้ออกตามสิ่งที่เกิดขึ้นแล้ว ไม่มีขั้นอนุมัติ — ติ๊กให้ลายเซ็นของบริษัทขึ้นบนใบได้เลย */}
      {!approvalDoc && !finished ? (
        <div className="card">
          <div className="card-body space-y-3">
            <p className="text-sm font-semibold flex items-center gap-2">
              <PenLine size={15} /> ลายเซ็นผู้มีอำนาจลงนาม
            </p>
            {internalSignedAt ? (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="badge badge-ok">เซ็นแล้ว</span>
                <span>
                  {internalSignerName} · {formatDateTimeTh(internalSignedAt)}
                </span>
              </div>
            ) : (
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={digitalSign}
                  disabled={!canEdit || !hasCompanySignature || busy === 'digitalSignature'}
                  onChange={(e) => toggleDigitalSignature(e.target.checked)}
                />
                <span>
                  ใช้ลายเซ็นดิจิทัลของบริษัท
                  <span className="block text-xs text-[var(--color-ink-muted)]">
                    {hasCompanySignature
                      ? 'ติ๊กแล้วไฟล์ลายเซ็นที่ตั้งไว้จะขึ้นบนเอกสารใบนี้ทันที ทั้งบนหน้าจอ หน้าพิมพ์ และไฟล์ JPG'
                      : 'บริษัทนี้ยังไม่ได้อัปโหลดไฟล์ลายเซ็น — ตั้งได้ที่หน้า “ข้อมูลบริษัท + VAT” แถบหัวเอกสาร'}
                  </span>
                </span>
              </label>
            )}
          </div>
        </div>
      ) : null}

      {/* ---- ลิงก์ที่เพิ่งสร้าง ---- */}
      {shareUrl ? (
        <div className="card border-[var(--color-brand)]/30">
          <div className="card-body space-y-2">
            <p className="text-sm font-medium">ลิงก์สำหรับส่งให้ลูกค้า</p>
            <div className="flex gap-2">
              <input className="input font-mono text-xs" readOnly value={shareUrl} onFocus={(e) => e.target.select()} />
              <button
                className="btn btn-secondary btn-sm shrink-0"
                onClick={() => {
                  navigator.clipboard.writeText(shareUrl);
                  toast.success('คัดลอกแล้ว');
                }}
              >
                <Copy size={14} /> คัดลอก
              </button>
            </div>
            <p className="text-xs text-[var(--color-ink-muted)] leading-relaxed">
              ลูกค้าเปิดลิงก์นี้ได้โดยไม่ต้องล็อกอิน กรอกชื่อ เซ็นชื่อ แล้วกดส่งกลับ —
              {isQuotation ? ' สถานะในระบบจะเปลี่ยนเป็น “ลูกค้ายืนยันแล้ว” ทันที' : ' ลายเซ็นจะขึ้นบนเอกสารทันที'}
              {' '}· ลูกค้าบันทึกเป็น PDF/รูป หรือสั่งพิมพ์จากลิงก์เดียวกันได้ ทั้งก่อนและหลังเซ็น
              <br />
              <strong>คัดลอกเก็บไว้ตอนนี้</strong> — ระบบเก็บเฉพาะค่าที่เข้ารหัสไว้ จึงแสดงลิงก์นี้ซ้ำไม่ได้
              ถ้าทำหาย ต้องกดสร้างลิงก์ใหม่ (ลิงก์เดิมจะใช้ไม่ได้ทันที)
            </p>
          </div>
        </div>
      ) : shareEnabled ? (
        <p className="text-xs text-[var(--color-ink-muted)]">
          มีลิงก์แชร์ที่ยังใช้งานได้อยู่ — หากทำลิงก์หาย กด &ldquo;สร้างลิงก์ใหม่&rdquo; (ลิงก์เดิมจะใช้ไม่ได้)
        </p>
      ) : null}

      {/* ---- ยืนยันแทนลูกค้า ---- */}
      {confirming ? (
        <div className="card w-full sm:w-[28rem] p-3 space-y-3">
          <p className="text-sm font-medium">ยืนยันใบเสนอราคาแทนลูกค้า</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="field mb-0">
              <label className="label" htmlFor="cf-name">
                ชื่อผู้ยืนยันฝั่งลูกค้า
              </label>
              <input
                id="cf-name"
                className="input"
                placeholder="เว้นว่าง = ใช้ชื่อลูกค้าบนเอกสาร"
                value={confirmForm.acceptedByName}
                onChange={(e) => setConfirmForm((f) => ({ ...f, acceptedByName: e.target.value }))}
              />
            </div>
            <div className="field mb-0">
              <label className="label" htmlFor="cf-channel">
                ยืนยันผ่านช่องทาง
              </label>
              <select
                id="cf-channel"
                className="select"
                value={confirmForm.channel}
                onChange={(e) => setConfirmForm((f) => ({ ...f, channel: e.target.value }))}
              >
                {['โทรศัพท์', 'LINE', 'อีเมล', 'พบหน้า', 'เอกสาร PO'].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="field mb-0">
            <label className="label" htmlFor="cf-note">
              หมายเหตุ
            </label>
            <input
              id="cf-note"
              className="input"
              placeholder="เช่น คุณสมชายตกลงทางโทรศัพท์ 10:30 น."
              value={confirmForm.note}
              onChange={(e) => setConfirmForm((f) => ({ ...f, note: e.target.value }))}
            />
          </div>
          <p className="text-xs text-[var(--color-ink-muted)] leading-relaxed">
            บันทึกไว้ว่าคุณเป็นผู้ยืนยัน — ต่างจากใบที่ลูกค้าเซ็นเองผ่านลิงก์ ซึ่งจะมีลายเซ็นและ IP กำกับ
            เมื่อยืนยันแล้วจะเริ่มบันทึกรับมัดจำได้ทันที
          </p>
          <div className="flex justify-end gap-2">
            <button className="btn btn-ghost btn-sm" onClick={() => setConfirming(false)}>
              ปิด
            </button>
            <button
              className="btn btn-primary btn-sm"
              disabled={busy === 'confirm'}
              onClick={async () => {
                if (await act('confirm', confirmForm)) {
                  toast.success('ยืนยันใบเสนอราคาแล้ว — บันทึกรับเงินได้เลย');
                  setConfirming(false);
                  router.refresh();
                }
              }}
            >
              {busy === 'confirm' ? <LoaderCircle size={14} className="animate-spin" /> : null} ยืนยัน
            </button>
          </div>
        </div>
      ) : null}

      {/* ---- ยกเลิกเอกสาร ---- */}
      {cancelling ? (
        <div className="card w-full sm:w-96 p-3 space-y-2">
          <label className="label" htmlFor="cancel-reason">
            เหตุผลที่ยกเลิก <span className="text-[var(--color-danger)]">*</span>
          </label>
          <textarea
            id="cancel-reason"
            className="textarea min-h-20"
            placeholder="เช่น ออกเลขที่ผิด / ลูกค้าขอแก้ไขรายการ"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <button className="btn btn-ghost btn-sm" onClick={() => setCancelling(false)}>
              ปิด
            </button>
            <button
              className="btn btn-danger btn-sm"
              onClick={async () => {
                if (!reason.trim()) {
                  toast.error('กรุณาระบุเหตุผล');
                  return;
                }
                if (await act('cancel', { reason })) {
                  toast.success('ยกเลิกเอกสารแล้ว');
                  setCancelling(false);
                  router.refresh();
                }
              }}
              disabled={busy === 'cancel'}
            >
              ยืนยันยกเลิก
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * ส่งเอกสารให้ลูกค้าทางอีเมล
 *
 * ถามสถานะการตั้งค่าจากเซิร์ฟเวอร์ก่อนเปิดฟอร์ม — ถ้ายังไม่ได้ตั้ง SMTP ไว้
 * บอกให้ชัดตั้งแต่แรกว่าต้องไปตั้งค่าอะไร ดีกว่าให้พิมพ์อีเมลจนเสร็จแล้วค่อยเจอ error
 */
function EmailDialog({ id, docType, onClose, onSent }) {
  const [state, setState] = useState({ loading: true, ready: false, channel: null });
  const [form, setForm] = useState({ to: '', message: '', attachEtax: false });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/sales/${id}/email`)
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        setState({ loading: false, ready: d.mailer?.ready ?? false, channel: d.mailer?.channel ?? null });
        if (d.customerEmail) setForm((f) => ({ ...f, to: d.customerEmail }));
      })
      .catch(() => !cancelled && setState({ loading: false, ready: false, channel: null }));
    return () => {
      cancelled = true;
    };
  }, [id]);

  async function send(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch(`/api/sales/${id}/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'ส่งอีเมลไม่สำเร็จ');
        return;
      }
      toast.success(`ส่งไปที่ ${data.to} แล้ว`);
      if (data.etaxNote) toast(`ไม่ได้แนบไฟล์ e-Tax: ${data.etaxNote}`, { icon: '⚠️' });
      onClose();
      onSent?.();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
      <form
        onSubmit={send}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl text-start"
      >
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--color-line)]">
          <h3 className="font-semibold flex items-center gap-2">
            <Mail size={16} /> ส่งเอกสารให้ลูกค้าทางอีเมล
          </h3>
          <button type="button" className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {state.loading ? (
            <p className="text-sm text-[var(--color-ink-muted)]">กำลังตรวจการตั้งค่า…</p>
          ) : !state.ready ? (
            <div className="rounded-lg bg-[var(--color-warn-soft)] p-3 text-sm text-[var(--color-ink-soft)] leading-relaxed">
              ยังไม่ได้ตั้งค่าการส่งอีเมลบนเซิร์ฟเวอร์ — ใส่ค่าใดค่าหนึ่งในไฟล์ <code>.env</code> แล้วรีสตาร์ท:
              <br />
              <code>SMTP_HOST / SMTP_USER / SMTP_PASS / MAIL_FROM</code> (เช่น Gmail ต้องใช้รหัสผ่านสำหรับแอป)
              <br />
              หรือ <code>RESEND_API_KEY / MAIL_FROM</code>
            </div>
          ) : (
            <>
              <div className="field mb-0">
                <label className="label">
                  อีเมลลูกค้า <span className="text-[var(--color-danger)]">*</span>
                </label>
                <input
                  type="email"
                  className="input"
                  value={form.to}
                  onChange={(e) => setForm((f) => ({ ...f, to: e.target.value }))}
                  required
                  autoFocus
                />
              </div>

              <div className="field mb-0">
                <label className="label">ข้อความ</label>
                <textarea
                  className="textarea"
                  rows={3}
                  placeholder="เว้นว่างได้ ระบบจะใช้ข้อความมาตรฐาน"
                  value={form.message}
                  onChange={(e) => setForm((f) => ({ ...f, message: e.target.value }))}
                />
              </div>

              {docType !== 'quotation' ? (
                <label className="flex items-start gap-2 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    className="w-4 h-4 mt-0.5 accent-[var(--color-brand)]"
                    checked={form.attachEtax}
                    onChange={(e) => setForm((f) => ({ ...f, attachEtax: e.target.checked }))}
                  />
                  <span>
                    แนบไฟล์ e-Tax Invoice (XML)
                    <span className="block text-xs text-[var(--color-ink-muted)]">
                      สำหรับลูกค้าองค์กรที่ขอไฟล์ไปเข้าระบบของเขาเอง — เป็นไฟล์ก่อนลงลายมือชื่อดิจิทัล
                    </span>
                  </span>
                </label>
              ) : (
                <p className="text-xs text-[var(--color-ink-muted)] leading-relaxed">
                  ระบบจะสร้างลิงก์ให้ลูกค้ากดยืนยันใบเสนอราคาได้จากในอีเมลเลย
                  และบันทึกให้ด้วยว่าลูกค้าเปิดดูเมื่อไร
                </p>
              )}
            </>
          )}
        </div>

        <div className="flex justify-end gap-2 px-5 py-3 border-t border-[var(--color-line)]">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            ปิด
          </button>
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !state.ready}>
            {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Send size={14} />} ส่งอีเมล
          </button>
        </div>
      </form>
    </div>
  );
}
