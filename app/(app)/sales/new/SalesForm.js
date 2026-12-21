'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import toast from 'react-hot-toast';
import { Building2, LoaderCircle, Package, Plus, RefreshCw, Trash2, TriangleAlert, Wand2, X } from 'lucide-react';
import { BUSINESS_LINES, detectBusinessLine } from '@/lib/business-line';
import { formatBaht, toISODate } from '@/lib/thai';
import {
  summariseDocument,
  availableDocTypes,
  defaultVatFor,
  composeAddress,
  bahtText,
  DEFAULT_QUOTATION_TERMS,
  BLANK_DATE_DOC_TYPES,
} from '@/lib/tax';
import { UNIT_OPTIONS, UNIT_LIST_ID } from '@/lib/units';
import LookupInput, { ProductOption, PartnerOption } from '@/components/LookupInput';
import { SALES_FORM_DOC_TYPES, POS_ONLY_MESSAGE } from '@/lib/pos';

const EMPTY_ITEM = { name: '', description: '', quantity: 1, unitLabel: 'รายการ', unitPrice: '', discountAmount: 0, isVatExempt: false, itemId: null, sku: null };

/** ค่าเริ่มต้นของฟอร์ม — ใบใหม่เริ่มจากค่าว่าง ใบที่แก้ไขเริ่มจากค่าที่บันทึกไว้ */
function initialForm(doc) {
  if (!doc) {
    return {
      issueDate: toISODate(new Date()),
      hideIssueDate: false,
      validUntil: '',
      dueDate: '',
      customerName: '',
      customerTaxId: '',
      // ว่างไว้ — เดิมเติม "สำนักงานใหญ่" ให้ทุกใบ ลูกค้าบุคคลทั่วไปจึงมีสาขาติดมาบนเอกสาร
      customerBranch: '',
      customerAddress: '',
      customerPhone: '',
      customerEmail: '',
      contactPerson: '',
      discountAmount: 0,
      vatMode: 'none',
      vatRate: 0,
      withholdingRate: '',
      depositPercent: '',
      depositAmount: '',
      depositMode: 'percent',
      notes: '',
      terms: '',
      internalNotes: '',
      businessLine: null,
    };
  }
  const date = (v) => (v ? String(v).slice(0, 10) : '');
  const numOrBlank = (v) => (v == null ? '' : String(Number(v)));
  return {
    issueDate: date(doc.issueDate),
    hideIssueDate: Boolean(doc.hideIssueDate),
    validUntil: date(doc.validUntil),
    dueDate: date(doc.dueDate),
    customerName: doc.customerName ?? '',
    customerTaxId: doc.customerTaxId ?? '',
    customerBranch: doc.customerBranch ?? '',
    customerAddress: doc.customerAddress ?? '',
    customerPhone: doc.customerPhone ?? '',
    customerEmail: doc.customerEmail ?? '',
    contactPerson: doc.contactPerson ?? '',
    discountAmount: Number(doc.discountAmount ?? 0),
    vatMode: doc.vatMode ?? 'none',
    vatRate: Number(doc.vatRate ?? 0),
    withholdingRate: numOrBlank(doc.withholdingRate),
    depositPercent: numOrBlank(doc.depositPercent),
    // ไม่มี % แต่มียอดมัดจำ = ใบนี้กรอกมัดจำเป็นจำนวนเงิน
    depositAmount: doc.depositPercent == null && Number(doc.depositAmount) > 0 ? String(Number(doc.depositAmount)) : '',
    depositMode: doc.depositPercent == null && Number(doc.depositAmount) > 0 ? 'amount' : 'percent',
    notes: doc.notes ?? '',
    terms: doc.terms ?? '',
    internalNotes: doc.internalNotes ?? '',
    businessLine: doc.businessLine ?? null,
  };
}

/**
 * ฟอร์มออกเอกสารขาย — ใช้ทั้งตอนออกใบใหม่และตอนแก้ใบเดิม
 *
 * "ปุ่ม setup หัวบริษัทอัตโนมัติ" ทำงานสองชั้น:
 *   1. เลือกบริษัท -> หัวเอกสาร เงื่อนไข และค่า VAT ถูกเติมทันที
 *   2. ปุ่ม "ดึงค่าตั้งต้นใหม่" -> ดึงค่าจากโปรไฟล์บริษัทมาทับ เผื่อแก้ที่หน้าตั้งค่าแล้ว
 *
 * โหมดแก้ไข (`initialDoc` ไม่ว่าง) ล็อกบริษัทผู้ออกกับชนิดเอกสารไว้ — สองอย่างนี้
 * ผูกกับเลขที่เอกสารที่ออกไปแล้ว เปลี่ยนเมื่อไรใบที่ลูกค้าถืออยู่จะกลายเป็นคนละใบ
 *
 * ยอดเงินคำนวณด้วย summariseDocument() ตัวเดียวกับที่ API ใช้
 */
export default function SalesForm({ companies, defaultCompanyId, defaultType, initialDoc, needsReason = false, prefill = null }) {
  const router = useRouter();
  const editing = Boolean(initialDoc);
  const [companyId, setCompanyId] = useState(
    initialDoc?.companyId ?? companies.find((c) => c.id === defaultCompanyId)?.id ?? companies[0]?.id ?? ''
  );
  const company = companies.find((c) => c.id === companyId);
  /**
   * บัญชีรับโอนบนใบนี้ — '' = บัญชีหลักของบริษัท · 'none' = ไม่แสดงบัญชี · id = บัญชีที่เลือก
   * ใบเดิมที่ยังไม่เคยเลือก จับคู่จากเลขบัญชีที่พิมพ์อยู่บนใบ
   */
  const bankAccounts = company?.bankAccounts ?? [];
  const [bankAccountId, setBankAccountId] = useState(() => {
    const snap = initialDoc?.issuerSnapshot;
    if (!snap) return '';
    const list = companies.find((c) => c.id === initialDoc.companyId)?.bankAccounts ?? [];
    if (snap.bankAccountId === 'none') return 'none';
    const match = list.find((a) => a.id === snap.bankAccountId) ?? list.find((a) => a.accountNo === snap.bankAccountNo);
    return match && !match.isDefault ? match.id : '';
  });

  const [docType, setDocType] = useState(initialDoc?.docType ?? defaultType);
  // ใบเสนอราคา/ใบแจ้งหนี้เว้นวันที่ได้ — ใบกำกับภาษีกฎหมายบังคับวันที่
  const canBlankDate = BLANK_DATE_DOC_TYPES.includes(docType);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [items, setItems] = useState(() =>
    initialDoc?.items?.length
      ? initialDoc.items.map((i) => ({
          name: i.name ?? '',
          description: i.description ?? '',
          quantity: Number(i.quantity ?? 1),
          unitLabel: i.unitLabel ?? 'รายการ',
          unitPrice: Number(i.unitPrice ?? 0),
          discountAmount: Number(i.discountAmount ?? 0),
          isVatExempt: Boolean(i.isVatExempt),
          itemId: i.itemId ?? null,
          sku: i.item?.sku ?? null,
        }))
      : prefill?.items?.length
        ? prefill.items.map((i) => ({ ...EMPTY_ITEM, ...i }))
        : [{ ...EMPTY_ITEM }]
  );
  // prefill = ใบใหม่ที่มาจากเครื่องมืออื่น (เช่นเครื่องคำนวณฟิล์ม) — เติมทับค่าว่างของใบใหม่
  const [form, setForm] = useState(() => ({ ...initialForm(initialDoc), ...(initialDoc ? {} : (prefill?.form ?? {})) }));

  /** เดาสายธุรกิจจากรายการที่กรอกไว้ — ฟังก์ชันเดียวกับที่เซิร์ฟเวอร์ใช้ */
  function detectLine() {
    const result = detectBusinessLine({ items, notes: form.notes, terms: form.terms, customerName: form.customerName });
    if (!result.line) {
      toast.error('ยังดูไม่ออกว่าเป็นธุรกิจไหน — กรอกรายการให้ละเอียดขึ้นหรือเลือกเอง');
      return;
    }
    setForm((f) => ({ ...f, businessLine: result.line }));
    toast.success(
      `น่าจะเป็นงาน${BUSINESS_LINES[result.line]?.short}${
        result.matched.length ? ` (เจอคำว่า “${result.matched.slice(0, 3).join('”, “')}”)` : ''
      }`
    );
  }

  // ร้านที่ออกบิลที่ POS: ฟอร์มนี้ออกได้แค่ใบเสนอราคา (โหมดแก้ไขแสดงชนิดเดิมของใบ)
  const docTypes = useMemo(
    () => availableDocTypes(company).filter((t) => editing || !SALES_FORM_DOC_TYPES || SALES_FORM_DOC_TYPES.includes(t.key)),
    [company, editing]
  );

  /** เติมค่าตั้งต้นจากโปรไฟล์บริษัท — เรียกตอนเปลี่ยนบริษัทและตอนกดปุ่ม */
  function applyCompanyDefaults(target = company) {
    if (!target) return;
    const vat = defaultVatFor(target);
    setForm((prev) => ({
      ...prev,
      vatMode: vat.vatMode,
      vatRate: vat.vatRate,
      withholdingRate: target.withholdingRate ? String(Number(target.withholdingRate)) : '',
      // เงื่อนไขของบริษัทคือเงื่อนไขใบเสนอราคา (ยืนราคา · มัดจำ) — ใบเสร็จ/ใบกำกับภาษีไม่ต้องมี
      // บริษัทที่ยังไม่ได้ตั้งของตัวเอง ใช้ชุดตั้งต้นไปก่อน ดีกว่าปล่อยช่องว่าง
      terms: docType === 'quotation' ? (target.quotationTerms ?? DEFAULT_QUOTATION_TERMS) : '',
    }));
    // บริษัทที่ไม่ได้จด VAT ออกใบกำกับภาษีไม่ได้ — ถอยไปเป็นใบเสร็จรับเงิน
    if (!target.vatRegistered && (docType === 'tax_invoice' || docType === 'receipt_tax_invoice')) {
      setDocType('receipt');
    }
  }

  // โหมดแก้ไขต้องไม่ดึงค่าตั้งต้นของบริษัททับตอนเปิดหน้า — จะกลายเป็นล้างเงื่อนไข
  // และค่า VAT ที่ตั้งไว้เฉพาะใบนี้ทิ้งโดยที่ยังไม่ได้แตะอะไรเลย
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      if (editing) return;
    }
    applyCompanyDefaults();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  /**
   * เปลี่ยนชนิดเอกสาร — เงื่อนไขใบเสนอราคาที่เติมให้อัตโนมัติไม่ควรติดไปบนใบเสร็จ
   * ("ยืนราคา 7 วัน · มัดจำ 50%" บนใบเสร็จรับเงินคือข้อความที่ผิดความหมาย)
   * ล้าง/เติมให้เฉพาะเมื่อช่องยังเป็นค่าตั้งต้น ข้อความที่พิมพ์เองไม่ถูกแตะ
   */
  const prevDocType = useRef(docType);
  useEffect(() => {
    if (prevDocType.current === docType) return;
    prevDocType.current = docType;
    const preset = company?.quotationTerms ?? DEFAULT_QUOTATION_TERMS;
    setForm((prev) => {
      if (docType === 'quotation' && !prev.terms?.trim()) return { ...prev, terms: preset };
      if (docType !== 'quotation' && prev.terms === preset) return { ...prev, terms: '' };
      return prev;
    });
  }, [docType, company]);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  /** ผูก/เลิกผูกรายการกับสินค้า — เติมชื่อ หน่วย และราคาขายจากสินค้า (แก้ทับได้) */
  function linkItem(index, patch) {
    setItems((prev) => prev.map((it, i) => (i === index ? { ...it, ...patch } : it)));
  }

  function updateItem(index, key, value) {
    setItems((prev) => prev.map((it, i) => (i === index ? { ...it, [key]: value } : it)));
  }

  const totals = useMemo(
    () =>
      summariseDocument({
        items: items.filter((i) => i.name.trim()),
        discountAmount: Number(form.discountAmount) || 0,
        vatMode: form.vatMode,
        vatRate: Number(form.vatRate) || 0,
        withholdingRate: form.withholdingRate === '' ? null : Number(form.withholdingRate),
        ...depositInput(form),
      }),
    [items, form]
  );

  async function submit(event, asDraft = false) {
    event.preventDefault();
    if (!form.customerName.trim()) {
      toast.error('กรุณากรอกชื่อลูกค้า');
      return;
    }
    const filled = items.filter((i) => i.name.trim());
    if (filled.length === 0) {
      toast.error('กรุณาเพิ่มรายการอย่างน้อย 1 รายการ');
      return;
    }

    if (editing && needsReason && !reason.trim()) {
      toast.error('ใบที่ลูกค้ายืนยันแล้ว ต้องระบุเหตุผลที่แก้ไข');
      return;
    }

    setBusy(true);
    try {
      const payload = {
        ...form,
        items: filled,
        withholdingRate: form.withholdingRate === '' ? null : Number(form.withholdingRate),
        ...depositInput(form),
        // ไม่เลือก = บัญชีหลัก (ใบใหม่) / คงบัญชีเดิม (ใบที่แก้)
        bankAccountId: bankAccountId || undefined,
      };
      delete payload.depositMode;
      if (editing && bankAccountId === '' && initialDoc?.issuerSnapshot?.bankAccountId) {
        // เคยเลือกบัญชีอื่นไว้ แล้วเปลี่ยนกลับเป็นบัญชีหลัก
        const def = bankAccounts.find((a) => a.isDefault);
        if (def) payload.bankAccountId = def.id;
      }
      const res = editing
        ? await fetch(`/api/sales/${initialDoc.id}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ...payload, action: 'update', reason: reason.trim() }),
          })
        : await fetch('/api/sales', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ...payload, ...(prefill?.extra ?? {}), companyId, docType, status: asDraft ? 'draft' : 'sent' }),
          });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success(
        editing
          ? `แก้ไข ${data.document.docNumber} เรียบร้อย`
          : `ออก${docTypes.find((t) => t.key === docType)?.labelTh ?? 'เอกสาร'}เลขที่ ${data.document.docNumber} แล้ว`
      );
      router.push(`/sales/${data.document.id}`);
      router.refresh();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => submit(e, false)} className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_20rem] items-start">
      <div className="space-y-5">
        {/* ---- บริษัทผู้ออก ---- */}
        <section className="card">
          <div className="card-header">
            <h3 className="card-title flex items-center gap-2">
              <Building2 size={16} /> ออกในนามบริษัท
            </h3>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => applyCompanyDefaults()}>
              <RefreshCw size={14} /> ดึงค่าตั้งต้นใหม่
            </button>
          </div>
          <div className="card-body space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="field">
                <label className="label" htmlFor="sd-company">
                  บริษัท
                </label>
                <select
                  id="sd-company"
                  className="select"
                  value={companyId}
                  onChange={(e) => {
                    setCompanyId(e.target.value);
                    setBankAccountId(''); // บัญชีเป็นของบริษัท — เปลี่ยนบริษัทแล้วกลับไปใช้บัญชีหลักของบริษัทใหม่
                  }}
                  disabled={editing}
                >
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.code})
                    </option>
                  ))}
                </select>
                {editing ? <p className="hint">บริษัทผู้ออกผูกกับเลขที่เอกสารแล้ว เปลี่ยนไม่ได้</p> : null}
              </div>

              <div className="field">
                <label className="label" htmlFor="sd-type">
                  ชนิดเอกสาร
                </label>
                <select
                  id="sd-type"
                  className="select"
                  value={docType}
                  onChange={(e) => setDocType(e.target.value)}
                  disabled={editing}
                >
                  {docTypes.map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.labelTh}
                    </option>
                  ))}
                </select>
                {SALES_FORM_DOC_TYPES && !editing ? (
                  <p className="hint">
                    {docType === 'invoice' ? 'ใบแจ้งหนี้ไม่ตัดสต็อก — รับเงินแล้วเปิดบิลใบเสร็จที่ POS · ' : ''}
                    {POS_ONLY_MESSAGE} ·{' '}
                    <Link href="/pos" className="text-[var(--color-brand)] underline">ไปหน้าขายหน้าร้าน</Link>
                  </p>
                ) : !company?.vatRegistered ? (
                  <p className="hint">บริษัทนี้ยังไม่ได้จดทะเบียน VAT จึงออกใบกำกับภาษีไม่ได้</p>
                ) : null}
              </div>
            </div>

            {/* ---- สายธุรกิจ ----
                 ตัดสินว่าใบนี้จะถูกหยิบไปเปิดงานในโมดูลไหนได้ (รถตู้/หม้อโปรด/สถานที่/เอเจนซี่)
                 ปุ่ม "ตรวจให้" อ่านจากรายการที่กรอกไว้แล้วเดาให้ — เดาผิดกดเปลี่ยนเองได้ */}
            <div className="field">
              <label className="label">สายธุรกิจของงานนี้</label>
              <div className="flex flex-wrap items-center gap-1.5">
                {Object.values(BUSINESS_LINES).map((line) => (
                  <button
                    key={line.key}
                    type="button"
                    className={`btn btn-sm ${form.businessLine === line.key ? 'btn-primary' : 'btn-ghost'}`}
                    onClick={() => setForm((f) => ({ ...f, businessLine: line.key }))}
                  >
                    {line.short}
                  </button>
                ))}
                <button
                  type="button"
                  className={`btn btn-sm ${form.businessLine ? 'btn-ghost' : 'btn-primary'}`}
                  onClick={() => setForm((f) => ({ ...f, businessLine: null }))}
                >
                  ยังไม่ระบุ
                </button>
                <button type="button" className="btn btn-secondary btn-sm ms-1" onClick={detectLine}>
                  <Wand2 size={14} /> ตรวจให้
                </button>
              </div>
              <p className="hint">
                {form.businessLine
                  ? `ใบนี้จะขึ้นในรายการเปิดงานของ${BUSINESS_LINES[form.businessLine]?.label}เท่านั้น`
                  : 'ยังไม่ระบุ = ทุกโมดูลหยิบไปเปิดงานได้ · แก้ทีหลังได้ที่หน้าเอกสาร'}
              </p>
            </div>

            {/* หัวเอกสารที่จะถูกพิมพ์ลงบนใบ — เติมอัตโนมัติจากโปรไฟล์บริษัท */}
            <div className="rounded-lg bg-[var(--color-surface-muted)] p-3 text-sm">
              <p className="font-semibold">{company?.legalName || company?.name}</p>
              <p className="text-[var(--color-ink-soft)] text-xs mt-0.5">
                {composeAddress(company) ?? 'ยังไม่ได้กรอกที่อยู่'}
              </p>
              <p className="text-[var(--color-ink-soft)] text-xs">
                {company?.taxId ? `เลขประจำตัวผู้เสียภาษี ${company.taxId}` : 'ยังไม่ได้กรอกเลขผู้เสียภาษี'}
                {company?.branchName ? ` (${company.branchName})` : ''}
                {company?.phone ? ` · โทร. ${company.phone}` : ''}
              </p>
              {(!company?.taxId || !company?.addressLine) && (
                <p className="mt-2 text-xs text-[var(--color-warn)] flex items-start gap-1.5">
                  <TriangleAlert size={13} className="mt-0.5 shrink-0" />
                  ข้อมูลหัวบริษัทยังไม่ครบ —{' '}
                  <Link href="/settings/company" className="underline">
                    ไปกรอกที่หน้าข้อมูลบริษัท
                  </Link>
                </p>
              )}
            </div>
          </div>
        </section>

        {/* ---- ลูกค้า ---- */}
        <section className="card">
          <div className="card-header">
            <h3 className="card-title">ข้อมูลลูกค้า</h3>
          </div>
          <div className="card-body grid gap-4 sm:grid-cols-2">
            <div className="field sm:col-span-2">
              <label className="label" htmlFor="sd-cname">
                ชื่อลูกค้า / บริษัท <span className="text-[var(--color-danger)]">*</span>
              </label>
              <LookupInput
                id="sd-cname"
                endpoint="/api/lookup/partners"
                params={{ type: 'customer' }}
                resultKey="partners"
                renderItem={PartnerOption}
                placeholder="พิมพ์ชื่อ รหัส เบอร์โทร หรือเลขภาษี — ลูกค้าใหม่พิมพ์ชื่อเองได้"
                value={form.customerName}
                onChange={(text) => setForm((f) => ({ ...f, customerName: text }))}
                onSelect={(p) =>
                  setForm((f) => ({
                    ...f,
                    customerName: p.name,
                    customerTaxId: p.taxId ?? '',
                    customerBranch: p.taxBranch ? (p.taxBranch === '00000' ? 'สำนักงานใหญ่' : p.taxBranch) : f.customerBranch,
                    customerAddress: p.address ?? f.customerAddress,
                    customerPhone: p.phone ?? f.customerPhone,
                    customerEmail: p.email ?? f.customerEmail,
                    contactPerson: p.contactName ?? f.contactPerson,
                  }))
                }
                required
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="sd-ctax">
                เลขประจำตัวผู้เสียภาษี
              </label>
              <input id="sd-ctax" className="input tnum" maxLength={13} value={form.customerTaxId} onChange={set('customerTaxId')} />
            </div>
            <div className="field">
              <label className="label" htmlFor="sd-cbranch">
                สาขา
              </label>
              <input
                id="sd-cbranch"
                className="input"
                placeholder="เช่น สำนักงานใหญ่ / 00001"
                value={form.customerBranch}
                onChange={set('customerBranch')}
              />
              <p className="hint">กรอกเฉพาะลูกค้านิติบุคคลที่มีเลขผู้เสียภาษี — บุคคลทั่วไปเว้นว่าง</p>
            </div>
            <div className="field sm:col-span-2">
              <label className="label" htmlFor="sd-caddr">
                ที่อยู่
              </label>
              <textarea id="sd-caddr" className="textarea min-h-16" value={form.customerAddress} onChange={set('customerAddress')} />
            </div>
            <div className="field">
              <label className="label" htmlFor="sd-cphone">
                โทรศัพท์
              </label>
              <input id="sd-cphone" className="input" value={form.customerPhone} onChange={set('customerPhone')} />
            </div>
            <div className="field">
              <label className="label" htmlFor="sd-cemail">
                อีเมล
              </label>
              <input id="sd-cemail" type="email" className="input" value={form.customerEmail} onChange={set('customerEmail')} />
            </div>
            <div className="field sm:col-span-2">
              <label className="label" htmlFor="sd-contact">
                ผู้ติดต่อ
              </label>
              <input id="sd-contact" className="input" value={form.contactPerson} onChange={set('contactPerson')} />
            </div>
          </div>
        </section>

        {/* ---- รายการ ---- */}
        <section className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">รายการ</h3>
              {SALES_FORM_DOC_TYPES ? (
                <p className="text-xs text-[var(--color-ink-muted)] mt-0.5">
                  กด &ldquo;เลือกสินค้า&rdquo; เพื่อผูกรายการกับสินค้าในระบบ — ตอนลูกค้าตกลง รายการที่ผูกไว้จะโหลดเข้า POS ให้ทันที
                  {items.some((i) => i.name.trim() && !i.itemId) ? (
                    <span className="text-[var(--color-warn)]"> · มี {items.filter((i) => i.name.trim() && !i.itemId).length} รายการที่ยังไม่ได้ผูก</span>
                  ) : null}
                </p>
              ) : null}
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setItems((p) => [...p, { ...EMPTY_ITEM }])}>
              <Plus size={14} /> เพิ่มรายการ
            </button>
          </div>
          {/* ---- จอเล็ก: การ์ดต่อรายการ ----
               ตารางหกคอลัมน์บีบลงจอมือถือแล้วช่องแคบจนอ่านค่าที่พิมพ์ไว้ไม่ออก
               (ช่อง "หน่วย" เหลือกว้างพอแสดงตัวอักษรเดียว) จึงเปลี่ยนเป็นการ์ดที่มี
               ป้ายกำกับทุกช่อง — ยาวกว่าแต่กรอกได้จริงด้วยนิ้วเดียว */}
          <div className="card-body space-y-3 sm:hidden">
            {items.map((item, index) => (
              <div key={index} className="rounded-lg border border-[var(--color-line)] p-3 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--color-ink-muted)]">
                    รายการที่ {index + 1}
                  </span>
                  {items.length > 1 ? (
                    <button
                      type="button"
                      className="p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
                      onClick={() => setItems((p) => p.filter((_, i) => i !== index))}
                      aria-label={`ลบรายการที่ ${index + 1}`}
                    >
                      <Trash2 size={15} />
                    </button>
                  ) : null}
                </div>

                <div className="field mb-0">
                  <label className="label" htmlFor={`m-name-${index}`}>ชื่อรายการ</label>
                  <LookupInput
                    id={`m-name-${index}`}
                    endpoint="/api/lookup/products"
                    scan
                    renderItem={ProductOption}
                    placeholder="พิมพ์ชื่อ รหัส หรือยิงบาร์โค้ด — หรือพิมพ์รายการบริการเอง"
                    value={item.name}
                    onChange={(text) => updateItem(index, 'name', text)}
                    onSelect={(p) => linkItem(index, productPatch(p, item))}
                  />
                  <ProductLink item={item} onPick={(patch) => linkItem(index, patch)} />
                </div>

                <div className="field mb-0">
                  <label className="label" htmlFor={`m-desc-${index}`}>คำอธิบายเพิ่มเติม</label>
                  <DescriptionBox
                    id={`m-desc-${index}`}
                    placeholder="สเปก รุ่น ขอบเขตงาน เงื่อนไข — กด Enter ขึ้นบรรทัดใหม่ได้"
                    value={item.description}
                    onChange={(text) => updateItem(index, 'description', text)}
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="field mb-0">
                    <label className="label" htmlFor={`m-qty-${index}`}>จำนวน</label>
                    <input
                      id={`m-qty-${index}`}
                      type="number" min="0" step="0.01" inputMode="decimal"
                      className="input tnum text-end"
                      value={item.quantity}
                      onChange={(e) => updateItem(index, 'quantity', e.target.value)}
                    />
                  </div>
                  <div className="field mb-0">
                    <label className="label" htmlFor={`m-unit-${index}`}>หน่วยนับ</label>
                    <input
                      id={`m-unit-${index}`}
                      className="input"
                      list={UNIT_LIST_ID}
                      placeholder="เช่น ชุด"
                      value={item.unitLabel}
                      onChange={(e) => updateItem(index, 'unitLabel', e.target.value)}
                    />
                  </div>
                  <div className="field mb-0">
                    <label className="label" htmlFor={`m-price-${index}`}>ราคา/หน่วย</label>
                    <input
                      id={`m-price-${index}`}
                      type="number" min="0" step="0.01" inputMode="decimal"
                      className="input tnum text-end"
                      placeholder="0.00"
                      value={item.unitPrice}
                      onChange={(e) => updateItem(index, 'unitPrice', e.target.value)}
                    />
                  </div>
                  <div className="field mb-0">
                    <label className="label" htmlFor={`m-disc-${index}`}>ส่วนลด</label>
                    <input
                      id={`m-disc-${index}`}
                      type="number" min="0" step="0.01" inputMode="decimal"
                      className="input tnum text-end"
                      value={item.discountAmount}
                      onChange={(e) => updateItem(index, 'discountAmount', e.target.value)}
                    />
                  </div>
                </div>

                <div className="flex items-baseline justify-between border-t border-[var(--color-line)] pt-2">
                  <span className="text-sm text-[var(--color-ink-muted)]">รวมรายการนี้</span>
                  <span className="tnum font-semibold">
                    {formatBaht(
                      (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0) - (Number(item.discountAmount) || 0)
                    )}
                  </span>
                </div>
              </div>
            ))}
          </div>

          {/* ---- จอกลางขึ้นไป: ตารางเหมือนเดิม ---- */}
          <div className="table-wrap hidden sm:block">
            <table className="table">
              <thead>
                <tr>
                  <th style={{ minWidth: '14rem' }}>รายการ</th>
                  <th className="num" style={{ minWidth: '5rem' }}>จำนวน</th>
                  <th style={{ minWidth: '7rem' }}>หน่วย</th>
                  <th className="num" style={{ minWidth: '7rem' }}>ราคา/หน่วย</th>
                  <th className="num" style={{ minWidth: '6rem' }}>ส่วนลด</th>
                  <th className="num" style={{ minWidth: '7rem' }}>รวม</th>
                  <th style={{ width: '3rem' }} />
                </tr>
              </thead>
              <tbody>
                {items.map((item, index) => (
                  <tr key={index}>
                    <td>
                      <div className="mb-1">
                        <LookupInput
                          endpoint="/api/lookup/products"
                    scan
                          renderItem={ProductOption}
                          placeholder="พิมพ์ชื่อ รหัส หรือยิงบาร์โค้ด"
                          value={item.name}
                          onChange={(text) => updateItem(index, 'name', text)}
                          onSelect={(p) => linkItem(index, productPatch(p, item))}
                        />
                      </div>
                      <ProductLink item={item} onPick={(patch) => linkItem(index, patch)} />
                      <DescriptionBox
                        placeholder="คำอธิบายเพิ่มเติม (ถ้ามี) — สเปก รุ่น ขอบเขตงาน · Enter ขึ้นบรรทัดใหม่"
                        value={item.description}
                        onChange={(text) => updateItem(index, 'description', text)}
                      />
                    </td>
                    <td>
                      <input
                        type="number" min="0" step="0.01" inputMode="decimal"
                        className="input tnum text-end"
                        value={item.quantity}
                        onChange={(e) => updateItem(index, 'quantity', e.target.value)}
                      />
                    </td>
                    <td>
                      {/* พิมพ์เองก็ได้ เลือกจากรายการก็ได้ — ดู lib/units.js */}
                      <input
                        className="input"
                        list={UNIT_LIST_ID}
                        value={item.unitLabel}
                        onChange={(e) => updateItem(index, 'unitLabel', e.target.value)}
                      />
                    </td>
                    <td>
                      <input
                        type="number" min="0" step="0.01" inputMode="decimal"
                        className="input tnum text-end"
                        placeholder="0.00"
                        value={item.unitPrice}
                        onChange={(e) => updateItem(index, 'unitPrice', e.target.value)}
                      />
                    </td>
                    <td>
                      <input
                        type="number" min="0" step="0.01" inputMode="decimal"
                        className="input tnum text-end"
                        value={item.discountAmount}
                        onChange={(e) => updateItem(index, 'discountAmount', e.target.value)}
                      />
                    </td>
                    <td className="num tnum">
                      {formatBaht(
                        (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0) - (Number(item.discountAmount) || 0),
                        { symbol: false }
                      )}
                    </td>
                    <td>
                      {items.length > 1 ? (
                        <button
                          type="button"
                          className="p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
                          onClick={() => setItems((p) => p.filter((_, i) => i !== index))}
                          aria-label="ลบรายการ"
                        >
                          <Trash2 size={14} />
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* รายการหน่วยนับใช้ร่วมกันทุกช่องในหน้านี้ ประกาศครั้งเดียวพอ */}
          <datalist id={UNIT_LIST_ID}>
            {UNIT_OPTIONS.map((u) => (
              <option key={u} value={u} />
            ))}
          </datalist>
        </section>

        {/* ---- ข้อความ ---- */}
        <section className="card">
          <div className="card-body grid gap-4 sm:grid-cols-2">
            {bankAccounts.length ? (
              <div className="field sm:col-span-2">
                <label className="label" htmlFor="sd-bank">
                  บัญชีรับโอน (พิมพ์บนเอกสาร &ldquo;ชำระเงินโดยโอนเข้าบัญชี&rdquo;)
                </label>
                <select id="sd-bank" className="select" value={bankAccountId} onChange={(e) => setBankAccountId(e.target.value)}>
                  {bankAccounts.map((a) =>
                    a.isDefault ? (
                      <option key={a.id} value="">
                        ⭐ {a.bankName} {a.accountNo} · {a.accountName}
                        {a.label ? ` (${a.label})` : ''} — บัญชีหลัก
                      </option>
                    ) : null
                  )}
                  {bankAccounts
                    .filter((a) => !a.isDefault)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.bankName} {a.accountNo} · {a.accountName}
                        {a.label ? ` (${a.label})` : ''}
                      </option>
                    ))}
                  <option value="none">ไม่แสดงบัญชีบนเอกสาร</option>
                </select>
              </div>
            ) : null}
            <div className="field">
              <label className="label" htmlFor="sd-notes">
                หมายเหตุถึงลูกค้า
              </label>
              <textarea id="sd-notes" className="textarea" value={form.notes} onChange={set('notes')} />
            </div>
            <div className="field">
              <label className="label" htmlFor="sd-terms">
                เงื่อนไข
              </label>
              <textarea id="sd-terms" className="textarea" value={form.terms} onChange={set('terms')} />
              <p className="hint">เติมจากค่าตั้งต้นของบริษัท แก้เฉพาะใบนี้ได้</p>
            </div>
            <div className="field sm:col-span-2">
              <label className="label" htmlFor="sd-internal">
                บันทึกภายใน (ลูกค้าไม่เห็น)
              </label>
              <input id="sd-internal" className="input" value={form.internalNotes} onChange={set('internalNotes')} />
            </div>
          </div>
        </section>
      </div>

      {/* ---- แผงสรุป ---- */}
      <aside className="card xl:sticky xl:top-20">
        <div className="card-header">
          <h3 className="card-title">สรุปยอด</h3>
        </div>
        <div className="card-body space-y-3.5 text-sm">
          <div className="grid grid-cols-2 gap-3">
            <div className="field">
              <label className="label" htmlFor="sd-issue">วันที่ออก</label>
              <input
                id="sd-issue"
                type="date"
                className={`input ${canBlankDate && form.hideIssueDate ? 'opacity-50' : ''}`}
                value={form.issueDate}
                onChange={set('issueDate')}
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="sd-valid">
                {docType === 'quotation' ? 'ยืนราคาถึง' : 'ครบกำหนด'}
              </label>
              <input
                id="sd-valid"
                type="date"
                className="input"
                value={docType === 'quotation' ? form.validUntil : form.dueDate}
                onChange={docType === 'quotation' ? set('validUntil') : set('dueDate')}
              />
            </div>
          </div>
          {canBlankDate ? (
            <div className="-mt-1.5">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={form.hideIssueDate}
                  onChange={(e) => setForm({ ...form, hideIssueDate: e.target.checked })}
                />
                ไม่ระบุวันที่บนเอกสาร (เว้นไว้เขียนเอง)
              </label>
              {form.hideIssueDate ? (
                <p className="hint">
                  พิมพ์ช่องวันที่เป็น ……/……/……{docType === 'invoice' ? ' (ครบกำหนดก็ว่างด้วย)' : ''} — วันที่ด้านบนยังใช้ในระบบสำหรับเลขที่และรายงาน
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="field">
            <label className="label" htmlFor="sd-vatmode">ภาษีมูลค่าเพิ่ม</label>
            <select
              id="sd-vatmode"
              className="select"
              value={form.vatMode}
              onChange={(e) => setForm({ ...form, vatMode: e.target.value, vatRate: e.target.value === 'none' ? 0 : Number(company?.vatRate ?? 7) })}
              disabled={!company?.vatRegistered}
            >
              <option value="none">ไม่มี VAT</option>
              <option value="exclusive">ราคายังไม่รวม VAT</option>
              <option value="inclusive">ราคารวม VAT แล้ว</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="field">
              <label className="label" htmlFor="sd-disc">ส่วนลดท้ายบิล</label>
              <input id="sd-disc" type="number" min="0" step="0.01" className="input tnum" value={form.discountAmount} onChange={set('discountAmount')} />
            </div>
            <div className="field">
              <label className="label" htmlFor="sd-wht">หัก ณ ที่จ่าย %</label>
              <input id="sd-wht" type="number" min="0" max="100" step="0.5" className="input tnum" placeholder="ไม่หัก" value={form.withholdingRate} onChange={set('withholdingRate')} />
            </div>
          </div>

          {docType === 'quotation' || docType === 'invoice' ? (
            /* มัดจำ — กรอกช่องไหนก็ได้ อีกช่องคำนวณให้ · ช่องที่กรอกล่าสุดเป็นตัวหลัก
               (% ตามยอดเมื่อแก้รายการ · จำนวนเงินคงที่) */
            <div className="grid grid-cols-2 gap-3">
              <div className="field mb-0">
                <label className="label" htmlFor="sd-dep">มัดจำ %</label>
                <input
                  id="sd-dep"
                  type="number"
                  min="0"
                  max="100"
                  step="any"
                  inputMode="decimal"
                  className={`input tnum ${form.depositMode !== 'amount' ? '' : 'text-[var(--color-ink-muted)]'}`}
                  placeholder="ไม่เก็บมัดจำ"
                  value={
                    form.depositMode !== 'amount'
                      ? form.depositPercent
                      : totals.grandTotal > 0 && totals.depositAmount > 0
                        ? String(Math.round((totals.depositAmount / totals.grandTotal) * 10000) / 100)
                        : ''
                  }
                  onChange={(e) => setForm((f) => ({ ...f, depositMode: 'percent', depositPercent: e.target.value, depositAmount: '' }))}
                />
              </div>
              <div className="field mb-0">
                <label className="label" htmlFor="sd-dep-amt">มัดจำ (บาท)</label>
                <input
                  id="sd-dep-amt"
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  className={`input tnum ${form.depositMode === 'amount' ? '' : 'text-[var(--color-ink-muted)]'}`}
                  placeholder="ไม่เก็บมัดจำ"
                  value={form.depositMode === 'amount' ? form.depositAmount : totals.depositAmount > 0 ? String(totals.depositAmount) : ''}
                  onChange={(e) => setForm((f) => ({ ...f, depositMode: 'amount', depositAmount: e.target.value, depositPercent: '' }))}
                />
              </div>
              {form.depositMode === 'amount' && Number(form.depositAmount) > totals.grandTotal && totals.grandTotal > 0 ? (
                <p className="col-span-2 text-xs text-[var(--color-warn)]">มัดจำเกินยอดรวม — ระบบใช้เท่ากับยอดรวม</p>
              ) : null}
            </div>
          ) : null}

          <div className="divider" />

          <Line label="รวมเป็นเงิน" value={formatBaht(totals.subtotal)} />
          {totals.discountAmount > 0 ? <Line label="ส่วนลด" value={`-${formatBaht(totals.discountAmount)}`} /> : null}
          {form.vatMode !== 'none' ? (
            <>
              <Line label="ราคาก่อนภาษี" value={formatBaht(totals.vatBase)} />
              <Line label={`VAT ${totals.vatRate}%`} value={formatBaht(totals.vatAmount)} />
            </>
          ) : null}
          <Line label="รวมทั้งสิ้น" value={<span className="font-semibold text-base">{formatBaht(totals.grandTotal)}</span>} />
          {totals.withholdingAmount > 0 ? (
            <>
              <Line label="หัก ณ ที่จ่าย" value={`-${formatBaht(totals.withholdingAmount)}`} />
              <Line label="ยอดชำระสุทธิ" value={<span className="font-semibold">{formatBaht(totals.netPayable)}</span>} />
            </>
          ) : null}
          {totals.depositAmount > 0 ? <Line label="มัดจำ" value={formatBaht(totals.depositAmount)} /> : null}

          <p className="text-xs text-[var(--color-ink-muted)] pt-1">({bahtText(totals.netPayable)})</p>

          <div className="divider" />

          {editing && needsReason ? (
            <div className="field">
              <label className="label" htmlFor="sd-reason">
                เหตุผลที่แก้ไข <span className="text-[var(--color-danger)]">*</span>
              </label>
              <textarea
                id="sd-reason"
                className="textarea min-h-16"
                placeholder="เช่น ลูกค้าขอเพิ่มรถอีก 1 คัน / ตกลงลดราคาใหม่ทางโทรศัพท์"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
              <p className="hint">ใบนี้ลูกค้ายืนยันแล้ว เหตุผลจะถูกเก็บไว้ในประวัติการเปลี่ยนแปลง</p>
            </div>
          ) : null}

          <button type="submit" className="btn btn-primary w-full" disabled={busy}>
            {busy ? <LoaderCircle size={16} className="animate-spin" /> : null}
            {editing ? 'บันทึกการแก้ไข' : 'ออกเอกสาร'}
          </button>
          {editing ? (
            <Link href={`/sales/${initialDoc.id}`} className="btn btn-ghost w-full">
              ยกเลิก
            </Link>
          ) : (
            <button type="button" className="btn btn-secondary w-full" onClick={(e) => submit(e, true)} disabled={busy}>
              บันทึกเป็นร่าง
            </button>
          )}
        </div>
      </aside>
    </form>
  );
}

function Line({ label, value }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-[var(--color-ink-muted)]">{label}</span>
      <span className="tnum text-end">{value}</span>
    </div>
  );
}

/** ค่าที่เติมเมื่อเลือกสินค้าจากช่องชื่อรายการ */
function productPatch(p, item) {
  return {
    itemId: p.id,
    sku: p.sku,
    name: p.name,
    unitLabel: p.unit || item.unitLabel,
    unitPrice: Number(p.salePrice) > 0 ? Number(p.salePrice) : item.unitPrice,
  }
}

/**
 * ป้ายบอกว่ารายการนี้ผูกกับสินค้าในคลัง (ตัดสต็อกได้) — กดกากบาทเพื่อเลิกผูก
 * กลายเป็นรายการข้อความอิสระ เช่น ค่าขนส่งพิเศษ (การเลือกสินค้าทำที่ช่องชื่อรายการ)
 */
function ProductLink({ item, onPick }) {
  if (!item.itemId) return null;
  return (
    <div className="mt-1 flex items-center gap-1.5 text-xs">
      <span className="badge badge-ok gap-1"><Package size={11} /> {item.sku ?? 'ผูกกับสินค้าแล้ว'}</span>
      <button type="button" className="text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]" onClick={() => onPick({ itemId: null, sku: null })} title="เลิกผูกกับสินค้า">
        <X size={12} />
      </button>
    </div>
  );
}

/**
 * ช่องคำอธิบายของรายการ — หลายบรรทัด ขยายตามข้อความเอง
 *
 * รายละเอียดสินค้า/งานมักยาวหลายบรรทัด (สเปก รุ่น ขอบเขตงาน) ช่องบรรทัดเดียวพิมพ์แล้ว
 * มองไม่เห็นทั้งหมด · บรรทัดที่พิมพ์ไว้แสดงบนเอกสารตามนั้น (white-space: pre-line)
 */
function DescriptionBox({ id, value, onChange, placeholder }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight + 2, 320)}px`;
  }, [value]);
  return (
    <textarea
      id={id}
      ref={ref}
      rows={2}
      className="textarea min-h-[3.75rem] text-sm leading-relaxed resize-y"
      placeholder={placeholder}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/**
 * มัดจำที่ส่งไปคำนวณ/บันทึก — ส่งเฉพาะช่องที่ผู้ใช้กรอก (อีกช่องเป็นแค่ตัวเลขที่คำนวณให้ดู)
 * % → depositPercent · จำนวนเงิน → depositPercent: null + depositAmount
 */
function depositInput(form) {
  if (form.depositMode === 'amount') {
    const n = Number(form.depositAmount);
    return { depositPercent: null, depositAmount: form.depositAmount === '' || !(n > 0) ? null : n };
  }
  return { depositPercent: form.depositPercent === '' ? null : Number(form.depositPercent), depositAmount: null };
}
