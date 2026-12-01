'use client';

import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { FileText, Lock, LoaderCircle, Plus, Search, Trash2, UserPlus, X } from 'lucide-react';
import SearchSelect from '@/components/SearchSelect';
import { formatBaht, toISODate } from '@/lib/thai';
import { customerLabel } from '@/lib/catering-customer';
import { CustomerDialog } from './CustomerPanel';

const EMPTY_ITEM = { itemName: '', quantity: 1, unitLabel: 'ชุด', unitPrice: '', menuId: null };

/**
 * เปิดออเดอร์เอง (ไม่ได้มาจากใบเสนอราคา)
 *
 * ลูกค้าเลือกจากทะเบียนด้วยช่องค้นหา — พิมพ์ชื่อหรือเบอร์ก็เจอ ไม่ต้องเลื่อนหา
 * และถ้าเป็นลูกค้าใหม่ กด "เพิ่มลูกค้าใหม่" เปิดฟอร์มเดียวกับหน้าทะเบียนลูกค้าได้เลย
 * โดยไม่ต้องออกจากฟอร์มออเดอร์ที่กรอกค้างไว้
 *
 * เหตุผลที่ยอมให้เปิดออเดอร์โดยไม่มีใบเสนอราคา: งานประจำอย่างปิ่นโตรายเดือน
 * ตกลงราคากันไว้แล้ว การบังคับให้ออกใบเสนอราคาทุกครั้งคือการสร้างเอกสารเปล่า
 */
export default function NewOrderDialog({ onClose, onCreated, quotation = null }) {
  const [customers, setCustomers] = useState(null);
  const [customerId, setCustomerId] = useState('');
  const [addingCustomer, setAddingCustomer] = useState(false);
  /**
   * เปิดจากใบเสนอราคา = ยกรายการมาตั้งต้น แล้วให้แก้ต่อได้
   *
   * รายการบนใบเสนอราคาเขียนแบบที่ลูกค้าอ่าน ("อาหารกล่อง 50 ชุด") ซึ่งยังไม่ผูกกับ
   * เมนูในทะเบียน — ต้องมาเลือกเมนูจริงตรงนี้ รายงานยอดขายรายเมนูจึงจะนับงานนี้ได้
   */
  const [items, setItems] = useState(() =>
    quotation?.items?.length
      ? quotation.items.map((i) => ({
          itemName: i.itemName ?? i.name ?? '',
          description: i.description ?? '',
          quantity: Number(i.quantity) || 1,
          unitLabel: i.unitLabel || 'ชุด',
          unitPrice: String(Number(i.unitPrice) || 0),
          menuId: null,
        }))
      : [{ ...EMPTY_ITEM }]
  );
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    eventDate: quotation?.eventDate ? toISODate(new Date(quotation.eventDate)) : toISODate(new Date()),
    // วันส่งเริ่มต้นเท่ากับวันงาน — งานส่วนใหญ่ส่งวันเดียวกัน ที่ต้องส่งล่วงหน้าค่อยแก้
    deliveryDate: quotation?.eventDate
      ? toISODate(new Date(quotation.eventDate))
      : toISODate(new Date()),
    deliveryTime: '',
    requiredByTime: '',
    eventDescription: quotation
      ? `ตาม${(quotation.sourceNumbers ?? [quotation.quotationNumber]).filter(Boolean).join(', ')}`.trim()
      : '',
    depositAmount: quotation?.requiredDeposit ? String(Number(quotation.requiredDeposit)) : '',
    discountAmount: quotation?.discountAmount ? String(Number(quotation.discountAmount)) : '',
    vatRate: quotation?.vatRate != null ? String(Number(quotation.vatRate)) : '',
    notes: '',
  });

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const [menus, setMenus] = useState([]);
  /** แถวที่กำลังเลือกเมนูอยู่ (index) — null = ไม่ได้เปิดตัวเลือก */
  const [picking, setPicking] = useState(null);

  /**
   * ออเดอร์นี้เปิดจากเอกสารหรือเปล่า
   *
   * ถ้าใช่ ราคาและจำนวนถูกล็อกตามเอกสารที่ตกลงกับลูกค้าแล้ว แก้ที่นี่จะทำให้ยอด
   * ของออเดอร์ไม่ตรงกับใบที่ลูกค้าถืออยู่ — เหลือแก้ได้แค่ "ชื่อรายการ" ให้ตรงกับ
   * เมนูในทะเบียน ซึ่งเป็นสิ่งที่ใบเสนอราคาไม่มีทางบอกได้อยู่แล้ว
   */
  const fromDocument = Boolean(quotation);

  // เมนูในทะเบียนไว้ให้เลือกแทนการพิมพ์เอง — รายการที่เลือกจากเมนูจะผูก menuId ไว้
  // ทำให้รายงานยอดขายรายเมนูนับได้ถูกต้องตั้งแต่ต้นทาง
  useEffect(() => {
    fetch('/api/catering/menus')
      .then((r) => r.json())
      .then((b) => setMenus(b.menus ?? []))
      .catch(() => setMenus([]));
  }, []);

  /**
   * เพิ่มรายการเองในออเดอร์ที่มาจากเอกสาร — ราคาเป็น 0 เสมอ
   *
   * ของที่ไม่ได้อยู่ในใบที่เสนอไปคือของที่ลูกค้ายังไม่ได้ตกลงจ่าย การใส่ราคาตรงนี้
   * จะกลายเป็นการเรียกเก็บที่ไม่มีเอกสารรองรับ — ถ้ามีค่าใช้จ่ายจริงต้องออกใบเพิ่ม
   */
  function addBlankItem() {
    setItems((prev) => [...prev, { ...EMPTY_ITEM, unitPrice: fromDocument ? 0 : '' }]);
  }

  function addFromMenu(menuId) {
    const menu = menus.find((m) => String(m.id) === String(menuId));
    if (!menu) return;
    setItems((prev) => {
      const next = [
        ...prev.filter((i) => i.itemName.trim() || i.menuId),
        {
          menuId: menu.id,
          itemName: menu.name,
          quantity: 1,
          unitLabel: menu.unitLabel ?? 'ชุด',
          unitPrice: String(Number(menu.unitPrice)),
        },
      ];
      return next;
    });
  }

  async function loadCustomers(selectId) {
    try {
      const res = await fetch('/api/catering/customers');
      const body = await res.json();
      setCustomers(body.customers ?? []);
      if (selectId) setCustomerId(String(selectId));
    } catch {
      setCustomers([]);
    }
  }

  useEffect(() => {
    loadCustomers(quotation?.customerId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateItem = (index, key, value) =>
    setItems((prev) => prev.map((it, i) => (i === index ? { ...it, [key]: value } : it)));

  const subtotal = items.reduce(
    (sum, i) => sum + (Number(i.quantity) || 0) * (Number(i.unitPrice) || 0),
    0
  );

  async function submit(event) {
    event.preventDefault();
    if (!customerId) {
      toast.error('กรุณาเลือกลูกค้า');
      return;
    }
    const filled = items.filter((i) => i.itemName.trim() && Number(i.quantity) > 0);
    if (filled.length === 0) {
      toast.error('กรุณาเพิ่มรายการอาหารอย่างน้อย 1 รายการ');
      return;
    }

    /**
     * ออเดอร์ที่มาจากเอกสารต้องผูกเมนูครบทุกแถวก่อนบันทึก
     *
     * ปล่อยผ่านแล้วรายงานยอดขายรายเมนูจะนับงานนี้ไม่ได้ตลอดไป และการตัดสต๊อกตาม
     * สูตรอาหารก็ทำไม่ได้ — เตือนตอนนี้ถูกกว่ามาตามแก้ทีหลังตอนปิดงาน
     */
    if (fromDocument) {
      const unmatched = filled.filter((i) => !i.menuId);
      if (unmatched.length > 0) {
        toast.error(
          `ยังมี ${unmatched.length} รายการที่ไม่ตรงกับเมนูในทะเบียน — กดที่ชื่อรายการเพื่อเลือกเมนู`
        );
        return;
      }
    }

    setBusy(true);
    try {
      const res = await fetch('/api/catering/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          customerId: Number(customerId),
          eventDate: form.eventDate,
          deliveryDate: form.deliveryDate || undefined,
          deliveryTime: form.deliveryTime || undefined,
          requiredByTime: form.requiredByTime || undefined,
          // เอกสารต้นทางทั้งชุด — sourceIds มาจากตัวเลือกหลายใบ ส่วน salesDocumentId
          // เป็นทางเดิมสำหรับที่เรียกแบบใบเดียว
          quotationIds: quotation?.sourceIds ?? undefined,
          quotationId: quotation?.sourceIds ? undefined : (quotation?.salesDocumentId ?? undefined),
          eventDescription: form.eventDescription || undefined,
          discountAmount: form.discountAmount === '' ? 0 : Number(form.discountAmount),
          vatRate: form.vatRate === '' ? 0 : Number(form.vatRate),
          depositAmount: form.depositAmount === '' ? 0 : Number(form.depositAmount),
          notes: form.notes || undefined,
          items: filled.map((i) => ({
            menuId: i.menuId ?? undefined,
            itemName: i.itemName.trim(),
            quantity: Number(i.quantity),
            unitLabel: i.unitLabel?.trim() || 'ชุด',
            unitPrice: Number(i.unitPrice) || 0,
          })),
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'เปิดออเดอร์ไม่สำเร็จ');
        return;
      }
      toast.success(`เปิดออเดอร์ ${body.order.orderNumber} แล้ว`);
      onCreated?.(body.order);
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/50 p-4" onMouseDown={onClose}>
        <div
          className="w-full max-w-3xl max-h-[90dvh] overflow-y-auto rounded-xl bg-[var(--color-surface)] shadow-xl"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="flex items-start justify-between gap-3 p-5 border-b border-[var(--color-line)]">
            <div>
              <h3 className="font-semibold">
                {quotation ? `เปิดออเดอร์จาก ${quotation.quotationNumber ?? 'ใบเสนอราคา'}` : 'เปิดออเดอร์ใหม่'}
              </h3>
              <p className="text-sm text-[var(--color-ink-soft)]">
                {quotation
                  ? 'ยกรายการจากใบเสนอราคามาให้แล้ว — เลือกเมนูในทะเบียนแทนรายการที่พิมพ์ไว้ และตรวจวันจัดส่งก่อนบันทึก'
                  : 'สำหรับงานที่ตกลงราคากันแล้วโดยไม่ได้ออกใบเสนอราคา'}
              </p>
            </div>
            <button className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
              <X size={16} />
            </button>
          </div>

          <form onSubmit={submit} className="p-5 space-y-4">
            {/* ---- ลูกค้า ---- */}
            <div className="field">
              <label className="label" htmlFor="no-customer">
                ลูกค้า <span className="text-[var(--color-danger)]">*</span>
              </label>
              <div className="flex flex-wrap gap-2">
                <div className="flex-1 min-w-56">
                  <SearchSelect
                    id="no-customer"
                    value={customerId}
                    onChange={setCustomerId}
                    placeholder={customers === null ? 'กำลังโหลดรายชื่อ…' : 'เลือกลูกค้า'}
                    searchPlaceholder="พิมพ์ชื่อลูกค้าหรือเบอร์โทร…"
                    disabled={customers === null}
                    options={(customers ?? []).map((c) => ({
                      value: String(c.id),
                      label: customerLabel(c),
                      hint: [c.phone !== '-' ? c.phone : null, c.customerCode].filter(Boolean).join(' · '),
                    }))}
                  />
                </div>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAddingCustomer(true)}>
                  <UserPlus size={15} /> เพิ่มลูกค้าใหม่
                </button>
              </div>
              <p className="hint">ลูกค้าใหม่ที่เพิ่มตรงนี้จะถูกเก็บเข้าทะเบียนลูกค้าให้อัตโนมัติ</p>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="field">
                <label className="label" htmlFor="no-date">
                  วันที่ต้องการอาหาร <span className="text-[var(--color-danger)]">*</span>
                </label>
                <input id="no-date" type="date" className="input" value={form.eventDate} onChange={set('eventDate')} required />
              </div>
              <div className="field">
                <label className="label" htmlFor="no-time">เวลาที่ต้องการ</label>
                <input id="no-time" type="time" className="input" value={form.requiredByTime} onChange={set('requiredByTime')} />
              </div>

              {/* วันส่งแยกจากวันงาน — งานเลี้ยงเช้ามักส่งตั้งแต่เย็นวันก่อน
                  ครัวใช้วันนี้วางแผนผลิตและปฏิทินจัดส่งอ่านจากช่องนี้ */}
              <div className="field">
                <label className="label" htmlFor="no-delivery">วันจัดส่ง</label>
                <input
                  id="no-delivery"
                  type="date"
                  className="input"
                  value={form.deliveryDate}
                  onChange={set('deliveryDate')}
                />
                <p className="hint">เว้นไว้ = ส่งวันเดียวกับวันงาน</p>
              </div>
              <div className="field">
                <label className="label" htmlFor="no-delivery-time">เวลาจัดส่ง</label>
                <input
                  id="no-delivery-time"
                  type="time"
                  className="input"
                  value={form.deliveryTime}
                  onChange={set('deliveryTime')}
                />
              </div>
              <div className="field">
                <label className="label" htmlFor="no-desc">ชื่องาน</label>
                <input
                  id="no-desc"
                  className="input"
                  placeholder="เช่น ปิ่นโตรายเดือน / งานเลี้ยงบริษัท"
                  value={form.eventDescription}
                  onChange={set('eventDescription')}
                />
              </div>
            </div>

            {/* ---- รายการอาหาร ---- */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <span className="label mb-0">รายการอาหาร</span>
                <div className="flex items-center gap-2">
                  {menus.length > 0 ? (
                    <div className="w-56">
                      <SearchSelect
                        value=""
                        onChange={addFromMenu}
                        placeholder="＋ เลือกจากเมนู"
                        searchPlaceholder="พิมพ์ชื่อเมนู…"
                        options={menus.map((m) => ({
                          value: String(m.id),
                          label: m.name,
                          hint: `${Number(m.unitPrice).toLocaleString('th-TH')} บาท/${m.unitLabel}${
                            m.category?.name ? ` · ${m.category.name}` : ''
                          }`,
                        }))}
                      />
                    </div>
                  ) : null}
                  <button type="button" className="btn btn-ghost btn-sm" onClick={addBlankItem}>
                    <Plus size={14} /> เพิ่มรายการเอง
                  </button>
                </div>
              </div>

              {/* บอกให้ชัดว่าทำไมแก้ราคาไม่ได้ ก่อนที่คนจะไปกดแล้วสงสัยว่าช่องเสีย */}
              {fromDocument ? (
                <p className="hint flex items-start gap-1.5 mb-2">
                  <Lock size={13} className="shrink-0 mt-0.5" />
                  <span>
                    ราคาและจำนวนล็อกตามเอกสารที่ตกลงกับลูกค้าแล้ว — แก้ได้เฉพาะ &ldquo;ชื่อรายการ&rdquo;
                    ให้ตรงกับเมนูในทะเบียน · รายการที่เพิ่มเองจะเป็นราคา 0
                    <span className="block text-[var(--color-warn)]">
                      โปรดเสนอราคาลูกค้าเพิ่มเติมหากมีค่าใช้จ่าย
                    </span>
                  </span>
                </p>
              ) : null}
              {picking != null ? (
                <MenuPickerDialog
                  menus={menus}
                  onClose={() => setPicking(null)}
                  onPick={(menu) => {
                    setItems((prev) =>
                      prev.map((it, i) =>
                        i === picking
                          ? {
                              ...it,
                              itemName: menu.name,
                              menuId: menu.id,
                              unitLabel: menu.unitLabel ?? it.unitLabel,
                              /* ราคาของออเดอร์ที่มาจากเอกสารยึดตามเอกสารเสมอ
                                 ไม่ใช่ราคาตั้งของเมนู — ลูกค้าตกลงราคาไหนก็ราคานั้น */
                              unitPrice: fromDocument ? it.unitPrice : (menu.unitPrice ?? it.unitPrice),
                            }
                          : it
                      )
                    );
                    setPicking(null);
                  }}
                />
              ) : null}

              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th style={{ minWidth: '14rem' }}>รายการ</th>
                      <th className="num" style={{ minWidth: '5rem' }}>จำนวน</th>
                      <th style={{ minWidth: '7rem' }}>หน่วย</th>
                      <th className="num" style={{ minWidth: '7rem' }}>ราคา/หน่วย</th>
                      <th className="num" style={{ minWidth: '7rem' }}>รวม</th>
                      <th style={{ width: '3rem' }} />
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item, index) => {
                      /**
                       * รายการที่ยกมาจากเอกสาร ต้องผูกกับเมนูในทะเบียนเสมอ
                       *
                       * ชื่อที่พิมพ์ในใบเสนอราคาเป็นภาษาที่ลูกค้าเข้าใจ ("ชุดอิ่มบุญพูนผล SET2
                       * จำนวน") ซึ่งไม่ตรงกับชื่อเมนูในทะเบียน — ถ้าปล่อยผ่าน รายงานยอดขาย
                       * รายเมนูจะนับงานนี้ไม่ได้ตลอดไป และตัดสต๊อกตามสูตรอาหารก็ทำไม่ได้
                       */
                      const unmatched = fromDocument && !item.menuId;
                      return (
                      <tr key={index} className={unmatched ? 'ctr-row-warn' : undefined}>
                        <td>
                          {/* กดที่ช่องแล้วเปิดรายการเมนูให้เลือก พร้อมช่องค้นหา —
                              พิมพ์เองแล้วสะกดไม่ตรงคือสาเหตุที่ผูกเมนูไม่ได้ตั้งแต่แรก */}
                          <button
                            type="button"
                            className={`input w-full text-start truncate ${
                              item.itemName ? '' : 'text-[var(--color-ink-muted)]'
                            }`}
                            onClick={() => setPicking(index)}
                          >
                            {item.itemName || 'กดเพื่อเลือกเมนู'}
                          </button>
                          {item.menuId ? (
                            <span className="badge badge-ok mt-1">ผูกกับเมนูในทะเบียน</span>
                          ) : unmatched ? (
                            <span className="badge badge-danger mt-1 animate-pulse">
                              ยังไม่ตรงกับเมนู — กดเพื่อเลือก
                            </span>
                          ) : null}
                        </td>
                        <td>
                          <input
                            type="number" min="0" step="1"
                            className="input tnum text-end"
                            value={item.quantity}
                            /* จำนวนมาจากเอกสารที่ตกลงกับลูกค้าแล้ว แก้ที่นี่จะทำให้
                               ยอดของออเดอร์ไม่ตรงกับใบที่ลูกค้าถืออยู่ */
                            disabled={fromDocument}
                            onChange={(e) => updateItem(index, 'quantity', e.target.value)}
                          />
                        </td>
                        <td>
                          <input
                            className="input"
                            value={item.unitLabel}
                            disabled={fromDocument}
                            onChange={(e) => updateItem(index, 'unitLabel', e.target.value)}
                          />
                        </td>
                        <td>
                          <input
                            type="number" min="0" step="0.01"
                            className="input tnum text-end"
                            placeholder="0.00"
                            value={item.unitPrice}
                            /* ราคาล็อกตามเอกสารเสมอ — รวมถึงรายการที่เพิ่มเองซึ่งเริ่มที่ 0
                               ถ้ามีค่าใช้จ่ายเพิ่ม ต้องเสนอราคาลูกค้าเป็นเอกสารใหม่ */
                            disabled={fromDocument}
                            onChange={(e) => updateItem(index, 'unitPrice', e.target.value)}
                          />
                        </td>
                        <td className="num tnum">
                          {formatBaht(
                            (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0),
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
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-4">
              <div className="field">
                <label className="label" htmlFor="no-discount">ส่วนลด (บาท)</label>
                <input id="no-discount" type="number" min="0" step="0.01" className="input tnum" value={form.discountAmount} onChange={set('discountAmount')} />
              </div>
              <div className="field">
                <label className="label" htmlFor="no-vat">VAT %</label>
                <input id="no-vat" type="number" min="0" max="30" step="0.5" className="input tnum" placeholder="0" value={form.vatRate} onChange={set('vatRate')} />
              </div>
              <div className="field">
                <label className="label" htmlFor="no-deposit">มัดจำที่รับแล้ว (บาท)</label>
                <input id="no-deposit" type="number" min="0" step="0.01" className="input tnum" value={form.depositAmount} onChange={set('depositAmount')} />
              </div>
              <div className="field">
                <label className="label">รวมก่อนส่วนลด</label>
                <p className="input tnum text-end bg-[var(--color-surface-muted)]">{formatBaht(subtotal)}</p>
              </div>
            </div>

            <div className="field">
              <label className="label" htmlFor="no-notes">หมายเหตุ</label>
              <textarea
                id="no-notes"
                className="textarea"
                placeholder="เช่น ไม่ใส่ผักชี · ส่งที่ล็อบบี้ชั้น 1"
                value={form.notes}
                onChange={set('notes')}
              />
            </div>

            <div className="flex justify-end gap-2">
              <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
                ยกเลิก
              </button>
              <button className="btn btn-primary btn-sm" disabled={busy}>
                {busy ? <LoaderCircle size={15} className="animate-spin" /> : <FileText size={15} />}
                เปิดออเดอร์
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* ฟอร์มเพิ่มลูกค้าซ้อนอยู่ด้านบน — ปิดแล้วกลับมาที่ฟอร์มออเดอร์ที่กรอกค้างไว้ */}
      {addingCustomer ? (
        <CustomerDialog
          customer={{}}
          title="เพิ่มลูกค้าใหม่"
          onClose={() => setAddingCustomer(false)}
          onSaved={(created) => {
            setAddingCustomer(false);
            loadCustomers(created?.id);
          }}
        />
      ) : null}
    </>
  );
}


/**
 * เลือกเมนูจากทะเบียน — เปิดจากการกดที่ช่องชื่อรายการ
 *
 * เป็นกล่องเลือกเต็ม ๆ แทน dropdown แคบ ๆ เพราะร้านมีเมนูหลายสิบรายการและชื่อ
 * คล้ายกันมาก (SET1 / SET2 / SET5) การเห็นราคาและหมวดคู่กับชื่อช่วยไม่ให้เลือกผิดเซต
 *
 * ค้นจากชื่อและหมวด — คนจำได้ทั้งสองแบบ
 */
function MenuPickerDialog({ menus, onPick, onClose }) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const filtered = q
    ? menus.filter((m) => `${m.name} ${m.category?.name ?? ''}`.toLowerCase().includes(q))
    : menus;

  return (
    <div className="fixed inset-0 z-[60] grid place-items-center bg-slate-900/50 p-4" onClick={onClose}>
      <div
        className="flex flex-col w-full max-w-lg max-h-[80dvh] rounded-2xl bg-[var(--color-surface)] shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[var(--color-line)]">
          <h3 className="font-semibold">เลือกเมนู</h3>
          <button type="button" className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>

        <div className="p-3 border-b border-[var(--color-line)]">
          <div className="relative">
            <Search
              size={15}
              className="absolute start-3 top-1/2 -translate-y-1/2 text-[var(--color-ink-muted)]"
            />
            <input
              className="input ps-9"
              placeholder="พิมพ์ชื่อเมนูหรือหมวด…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              autoFocus
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[var(--color-line)]">
          {filtered.length === 0 ? (
            <p className="p-4 text-sm text-[var(--color-ink-muted)]">
              {menus.length === 0
                ? 'ยังไม่มีเมนูในทะเบียน — เพิ่มได้ที่แถบ "เมนู"'
                : 'ไม่พบเมนูที่ตรงกับคำค้น'}
            </p>
          ) : (
            filtered.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => onPick(m)}
                className="w-full text-start px-4 py-2.5 hover:bg-[var(--color-surface-muted)]"
              >
                <span className="block font-medium">{m.name}</span>
                <span className="block text-xs text-[var(--color-ink-muted)] tnum">
                  {Number(m.unitPrice).toLocaleString('th-TH')} บาท/{m.unitLabel}
                  {m.category?.name ? ` · ${m.category.name}` : ''}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

