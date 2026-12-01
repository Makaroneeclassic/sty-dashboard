'use client';

import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import {
  ChevronLeft,
  ChevronRight,
  LoaderCircle,
  PackageMinus,
  PackagePlus,
  Plus,
  Search,
  TriangleAlert,
  X,
  Scale,
  CalendarPlus,
  Trash2,
  ListPlus,
  ArrowDownWideNarrow,
  Pencil,} from 'lucide-react';
import { Card, Stat, EmptyState } from '@/components/ui';
import DeleteRecordButton from '@/components/DeleteRecordButton';
import { formatBaht, formatDateTh, formatDateTimeTh, toISODate } from '@/lib/thai';
import { WASTE_TYPES, MOVEMENT_TYPES, ISSUE_REASONS } from '@/lib/catering-workflow';

/**
 * คลังวัตถุดิบ — ล็อต วันหมดอายุ และการเคลื่อนไหว
 *
 * เรียงล็อตตาม FEFO เสมอ (หมดอายุใกล้สุดอยู่บน) เพราะนั่นคือลำดับที่ระบบจะหยิบ
 * ไปใช้จริงตอนปิดงาน — คนเปิดดูจะได้เห็นตรงกับที่ระบบทำ
 */
import BulkMaterialDialog from './BulkMaterialDialog';
import StockTimelineExport from './StockTimelineExport';

export default function InventoryPanel({ canManage, canDelete = false, isOwner = false, onChanged }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [openMaterial, setOpenMaterial] = useState(null);
  const [receiving, setReceiving] = useState(null);
  const [issuing, setIssuing] = useState(null);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [onlyLow, setOnlyLow] = useState(false);
  /**
   * ค่าเริ่มต้นคือ "คงเหลือมากไปน้อย" — ต้องตรงกับตัวแรกของ INVENTORY_SORTS
   * ฝั่งเซิร์ฟเวอร์ ไม่งั้นปุ่มที่ไฮไลต์ตอนเปิดหน้าจะไม่ตรงกับลำดับที่เห็นจริง
   */
  const [sort, setSort] = useState('stock');
  const [adding, setAdding] = useState(false);
  const [bulkAdding, setBulkAdding] = useState(false);
  const [editing, setEditing] = useState(null);

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({ page: String(page), perPage: '20' });
      if (query.trim()) params.set('q', query.trim());
      if (onlyLow) params.set('filter', 'low');
      params.set('sort', sort);

      const res = await fetch(`/api/catering/inventory?${params}`);
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'โหลดคลังไม่สำเร็จ');
        return;
      }
      setData(body);
    } finally {
      setLoading(false);
    }
  }, [page, query, onlyLow, sort]);

  useEffect(() => {
    // หน่วงตอนพิมพ์ค้นหา เพื่อไม่ให้ยิงทุกตัวอักษร
    const timer = setTimeout(load, query ? 250 : 0);
    return () => clearTimeout(timer);
  }, [load, query]);

  // เปลี่ยนคำค้นหรือตัวกรองแล้วกลับหน้าแรกเสมอ
  useEffect(() => {
    setPage(1);
  }, [query, onlyLow, sort]);

  if (loading) {
    return (
      <p className="flex items-center gap-2 text-sm text-[var(--color-ink-muted)] py-8 justify-center">
        <LoaderCircle size={16} className="animate-spin" /> กำลังโหลดคลัง…
      </p>
    );
  }

  const lowSet = new Set(data?.lowStock ?? []);

  return (
    <div className="space-y-4">
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <Stat label="วัตถุดิบทั้งหมด" value={data?.summary?.total ?? 0} icon="Package" />
        <Stat
          label="ต่ำกว่าจุดสั่งซื้อ"
          value={data?.summary?.lowStock ?? 0}
          icon="TriangleAlert"
          tone={(data?.summary?.lowStock ?? 0) > 0 ? 'danger' : 'ok'}
        />
        <Stat
          label="มูลค่าคงคลัง"
          value={formatBaht(data?.summary?.stockValue ?? 0, { decimals: 0 })}
          icon="Coins"
          tone="brand"
        />
        <Stat
          label="มูลค่าเสี่ยงหมดอายุ"
          value={formatBaht(data?.summary?.expiringValue ?? 0, { decimals: 0 })}
          sub="ภายใน 14 วัน"
          icon="Clock"
          tone={(data?.summary?.expiringValue ?? 0) > 0 ? 'warn' : 'ok'}
        />
      </div>

      <Card
        title={`วัตถุดิบ (${data?.page?.total ?? 0})`}
        bodyClass=""
        action={
          <span className="flex items-center gap-1.5">
            {/* ส่งออกเปิดให้ทุกคนที่เข้าหน้านี้ได้ — เป็นการอ่านข้อมูลที่เห็นอยู่แล้ว
                ไม่ใช่การแก้คลัง (สิทธิ์ยังถูกตรวจซ้ำที่ /api/export อีกชั้น) */}
            <StockTimelineExport />
            {canManage ? (
              <>
                {/* ทางลัดสำหรับตอนกลับจากตลาดพร้อมใบเสร็จยาว ๆ — พิมพ์รวดเดียวแล้วให้
                    ระบบจับคู่กับของที่มีในคลังให้ ดีกว่ากดเพิ่มทีละชิ้นยี่สิบรอบ */}
                <button className="btn btn-secondary btn-sm" onClick={() => setBulkAdding(true)}>
                  <ListPlus size={14} /> เพิ่มหลายรายการ
                </button>
                <button className="btn btn-primary btn-sm" onClick={() => setAdding(true)}>
                  <Plus size={14} /> เพิ่มวัตถุดิบ
                </button>
              </>
            ) : null}
          </span>
        }
      >
        <div className="flex flex-wrap items-center gap-2 p-3 border-b border-[var(--color-line)]">
          <div className="relative flex-1 min-w-48">
            <Search size={15} className="absolute start-3 top-1/2 -translate-y-1/2 text-[var(--color-ink-muted)]" />
            <input
              className="input ps-9"
              placeholder="ค้นหาชื่อวัตถุดิบ รหัส หรือหมวด…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <button
            type="button"
            className={`badge cursor-pointer ${onlyLow ? 'badge-danger' : 'badge-neutral'}`}
            onClick={() => setOnlyLow((v) => !v)}
          >
            เฉพาะที่ถึงจุดสั่งซื้อ {data?.summary?.lowStock ?? 0}
          </button>

          {/* เรียงที่เซิร์ฟเวอร์เสมอ — ต้องเรียงทั้งคลังก่อนแบ่งหน้า ไม่ใช่เรียงเฉพาะ
              20 แถวที่กำลังเห็น รายการปุ่มมาจาก API เพื่อไม่ให้สองฝั่งหลุดจากกัน */}
          <div className="flex items-center gap-1 ms-auto">
            <ArrowDownWideNarrow size={14} className="text-[var(--color-ink-muted)]" />
            {(data?.sorts ?? []).map((s) => (
              <button
                key={s.key}
                type="button"
                className={`btn btn-sm ${sort === s.key ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setSort(s.key)}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        {(data?.materials?.length ?? 0) === 0 ? (
          <EmptyState
            icon="Package"
            title={query || onlyLow ? 'ไม่พบวัตถุดิบที่ตรงกับเงื่อนไข' : 'ยังไม่มีวัตถุดิบในคลัง'}
            description={
              query || onlyLow
                ? undefined
                : 'รัน npm run seed:catering -- --demo เพื่อใส่ตัวอย่าง หรือนำเข้าข้อมูลจริง'
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>SKU</th>
                  <th>ชื่อวัตถุดิบ</th>
                  <th>หมวด</th>
                  <th className="num">คงเหลือ</th>
                  <th className="num">จุดสั่งซื้อ</th>
                  <th>หมดอายุถัดไป</th>
                  <th className="num">ต้นทุนเฉลี่ย</th>
                  <th className="num">มูลค่า</th>
                  <th style={{ width: isOwner ? '13rem' : '9rem' }} />
                  {canDelete ? <th style={{ width: '2.5rem' }} /> : null}
                </tr>
              </thead>
              <tbody>
                {data.materials.map((m) => {
                  const low = lowSet.has(m.id);
                  return (
                    <tr key={m.id}>
                      <td className="tnum text-[var(--color-ink-muted)]">{m.sku}</td>
                      <td>
                        <button
                          className="font-medium text-[var(--color-brand)]"
                          onClick={() => setOpenMaterial(m.id)}
                        >
                          {m.name}
                        </button>
                        {m.isPerishable ? (
                          <span className="badge badge-warn ms-1.5">ของสด</span>
                        ) : null}
                      </td>
                      <td className="text-xs">{m.category?.name ?? '-'}</td>
                      <td className="num tnum">
                        <span className={low ? 'text-[var(--color-danger)] font-semibold' : ''}>
                          {Number(m.totalStock)} {m.baseUnit}
                        </span>
                      </td>
                      <td className="num tnum text-[var(--color-ink-muted)]">
                        {Number(m.reorderPoint)}
                      </td>
                      <td className="text-xs whitespace-nowrap">
                        <ExpiryCell date={m.nearestExpiry} />
                      </td>
                      <td className="num tnum">
                        {m.avgCost ? formatBaht(m.avgCost, { symbol: false }) : '-'}
                      </td>
                      <td className="num tnum">{formatBaht(m.totalStockValue, { decimals: 0 })}</td>
                      <td>
                        {canManage ? (
                          <div className="flex justify-end gap-1">
                            {/* แก้ทะเบียน (ชื่อ หมวด หน่วย) เป็นของ owner คนเดียว —
                                กระทบต้นทุนย้อนหลังทั้งหมด ไม่ใช่งานประจำวันของครัว */}
                            {isOwner ? (
                              <button
                                className="btn btn-ghost btn-sm"
                                onClick={() => setEditing(m)}
                                title="แก้ไขชื่อ หมวด หน่วยนับ และจุดสั่งซื้อ"
                              >
                                <Pencil size={14} /> แก้ไข
                              </button>
                            ) : null}
                            <button
                              className="btn btn-ghost btn-sm"
                              onClick={() => setReceiving(m)}
                              title="รับวัตถุดิบเข้าคลัง"
                            >
                              <PackagePlus size={14} /> รับเข้า
                            </button>
                            <button
                              className="btn btn-ghost btn-sm"
                              onClick={() => setIssuing(m)}
                              title="ตัดสต๊อกออกจากคลังด้วยมือ"
                              disabled={Number(m.totalStock) <= 0}
                            >
                              <PackageMinus size={14} /> ตัดสต๊อก
                            </button>
                          </div>
                        ) : null}
                      </td>
                      {canDelete ? (
                        <td className="text-end">
                          {/* ตารางนี้โหลดเอง — ต้องสั่ง load() หลังลบ ไม่ใช่ router.refresh() */}
                          <DeleteRecordButton
                            type="ctr_material"
                            id={m.id}
                            name={m.name}
                            onDeleted={() => {
                              load();
                              onChanged?.();
                            }}
                          />
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {(data?.page?.pages ?? 1) > 1 ? (
              <div className="flex items-center justify-between gap-2 px-3 py-2.5 border-t border-[var(--color-line)]">
                <span className="text-xs text-[var(--color-ink-muted)] tnum">
                  แสดง {(data.page.current - 1) * data.page.perPage + 1}–
                  {Math.min(data.page.current * data.page.perPage, data.page.total)} จาก {data.page.total} รายการ
                </span>
                <span className="flex items-center gap-1">
                  <button
                    className="btn btn-ghost btn-sm px-2"
                    onClick={() => setPage((p) => p - 1)}
                    disabled={data.page.current <= 1}
                    aria-label="หน้าก่อนหน้า"
                  >
                    <ChevronLeft size={15} />
                  </button>
                  <span className="text-sm tnum px-1">
                    {data.page.current} / {data.page.pages}
                  </span>
                  <button
                    className="btn btn-ghost btn-sm px-2"
                    onClick={() => setPage((p) => p + 1)}
                    disabled={data.page.current >= data.page.pages}
                    aria-label="หน้าถัดไป"
                  >
                    <ChevronRight size={15} />
                  </button>
                </span>
              </div>
            ) : null}
          </div>
        )}
      </Card>

      {data?.expiring?.length > 0 ? (
        <Card title={`ใกล้หมดอายุภายใน 14 วัน (${data.expiring.length})`} bodyClass="">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>วัตถุดิบ</th>
                  <th>ล็อต</th>
                  <th>หมดอายุ</th>
                  <th className="num">คงเหลือ</th>
                  <th className="num">มูลค่าเสี่ยง</th>
                  <th>ความเร่งด่วน</th>
                </tr>
              </thead>
              <tbody>
                {data.expiring.map((e) => (
                  <tr key={e.lotNumber}>
                    <td className="font-medium">{e.materialName}</td>
                    <td className="tnum text-xs">{e.lotNumber}</td>
                    <td className="text-sm whitespace-nowrap">{formatDateTh(e.expiryDate)}</td>
                    <td className="num tnum">
                      {e.remainingQuantity} {e.unitLabel}
                    </td>
                    <td className="num tnum">{formatBaht(e.valueAtRisk, { decimals: 0 })}</td>
                    <td>
                      <SeverityBadge daysLeft={e.daysLeft} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      {openMaterial ? (
        <MaterialDialog
          materialId={openMaterial}
          canManage={canManage}
          onClose={() => setOpenMaterial(null)}
          onChanged={() => {
            load();
            onChanged?.();
          }}
        />
      ) : null}

      {receiving ? (
        <ReceiveDialog
          material={receiving}
          onClose={() => setReceiving(null)}
          onDone={() => {
            setReceiving(null);
            load();
            onChanged?.();
          }}
        />
      ) : null}

      {issuing ? (
        <IssueDialog
          material={issuing}
          reasons={data?.issueReasons ?? ISSUE_REASONS}
          onClose={() => setIssuing(null)}
          onDone={() => {
            setIssuing(null);
            load();
            onChanged?.();
          }}
        />
      ) : null}

      {adding ? (
        <NewMaterialDialog
          categories={data?.categories ?? []}
          onClose={() => setAdding(false)}
          onDone={() => {
            setAdding(false);
            load();
            onChanged?.();
          }}
        />
      ) : null}

      {bulkAdding ? (
        <BulkMaterialDialog
          onClose={() => setBulkAdding(false)}
          onDone={() => {
            load();
            onChanged?.();
          }}
        />
      ) : null}

      {editing ? (
        <EditMaterialDialog
          material={editing}
          categories={data?.categories ?? []}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            load();
            onChanged?.();
          }}
        />
      ) : null}
    </div>
  );
}

/** หน่วยนับที่คลังรองรับ — ต้องตรงกับ BASE_UNITS ฝั่ง API */
const BASE_UNITS = [
  { value: 'g', label: 'กรัม (g)' },
  { value: 'kg', label: 'กิโลกรัม (kg)' },
  { value: 'ml', label: 'มิลลิลิตร (ml)' },
  { value: 'l', label: 'ลิตร (l)' },
  { value: 'pcs', label: 'ชิ้น (pcs)' },
  { value: 'pack', label: 'แพ็ก (pack)' },
];

/**
 * แก้ทะเบียนวัตถุดิบ — เฉพาะ owner
 *
 * เดิมพิมพ์ชื่อผิดหรือเลือกหมวดผิดตอนเพิ่มแล้วแก้ไม่ได้เลย ต้องปิดการใช้งานตัวเดิม
 * แล้วสร้างใหม่ ทำให้ประวัติการรับเข้า–เบิกใช้ของของชิ้นเดียวกันขาดเป็นสองท่อน
 *
 * ส่งเฉพาะช่องที่แก้จริง เพราะฝั่งเซิร์ฟเวอร์ตัดสินจากการมีอยู่ของคีย์ว่าจะแตะฟิลด์
 * ไหน — ส่งทุกช่องทุกครั้งจะเขียนทับค่าที่คนอื่นเพิ่งแก้ระหว่างที่กล่องนี้เปิดค้างอยู่
 */
function EditMaterialDialog({ material, categories, onClose, onDone }) {
  const [busy, setBusy] = useState(false);
  const base = {
    name: material.name ?? '',
    sku: material.sku ?? '',
    baseUnit: material.baseUnit ?? 'kg',
    categoryId: material.categoryId == null ? '' : String(material.categoryId),
    reorderPoint: String(Number(material.reorderPoint ?? 0)),
    reorderQuantity: String(Number(material.reorderQuantity ?? 0)),
    expiryAlertDays: String(Number(material.expiryAlertDays ?? 3)),
    isPerishable: material.isPerishable !== false,
    isActive: material.isActive !== false,
    notes: material.notes ?? '',
  };
  const [form, setForm] = useState(base);

  const set = (key) => (e) => {
    const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    setForm((f) => ({ ...f, [key]: value }));
  };

  const stock = Number(material.totalStock ?? 0);
  const unitChanged = form.baseUnit !== base.baseUnit;

  async function submit(event, { confirmUnitChange = false } = {}) {
    event?.preventDefault();

    const patch = { id: material.id };
    for (const key of Object.keys(base)) {
      if (form[key] !== base[key]) patch[key] = form[key];
    }
    if ('categoryId' in patch) patch.categoryId = form.categoryId || null;
    if (confirmUnitChange) patch.confirmUnitChange = true;

    if (Object.keys(patch).length === 1) {
      toast('ยังไม่ได้แก้อะไร');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch('/api/catering/materials', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success(`บันทึก "${body.material.name}" แล้ว`);
      onDone();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--color-line)]">
          <div className="min-w-0">
            <h3 className="font-semibold truncate">แก้ไขวัตถุดิบ</h3>
            <p className="text-xs text-[var(--color-ink-muted)] tnum">
              {material.sku} · คงเหลือ {stock} {base.baseUnit}
            </p>
          </div>
          <button type="button" className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className="field mb-0">
            <label className="label" htmlFor="edit-name">ชื่อวัตถุดิบ *</label>
            <input id="edit-name" className="input" value={form.name} onChange={set('name')} autoFocus required />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="field mb-0">
              <label className="label" htmlFor="edit-unit">หน่วยนับ *</label>
              <select id="edit-unit" className="input" value={form.baseUnit} onChange={set('baseUnit')}>
                {BASE_UNITS.map((u) => (
                  <option key={u.value} value={u.value}>{u.label}</option>
                ))}
              </select>
              {unitChanged && stock > 0 ? (
                <p className="hint text-[var(--color-danger)]">
                  ยังมีของค้าง {stock} {base.baseUnit} — ตัวเลขคงเหลือจะไม่ถูกแปลงให้
                  ({stock} {base.baseUnit} จะกลายเป็น {stock} {form.baseUnit})
                </p>
              ) : null}
            </div>
            <div className="field mb-0">
              <label className="label" htmlFor="edit-cat">หมวดหมู่</label>
              <select id="edit-cat" className="input" value={form.categoryId} onChange={set('categoryId')}>
                <option value="">ไม่ระบุ</option>
                {categories.map((c) => (
                  <option key={c.id} value={String(c.id)}>{c.name}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="field mb-0">
              <label className="label" htmlFor="edit-reorder">จุดสั่งซื้อ</label>
              <input
                id="edit-reorder"
                className="input"
                type="number"
                min="0"
                step="0.001"
                value={form.reorderPoint}
                onChange={set('reorderPoint')}
              />
              <p className="hint">เหลือน้อยกว่านี้จะขึ้นเตือนว่าถึงเวลาสั่งซื้อ</p>
            </div>
            <div className="field mb-0">
              <label className="label" htmlFor="edit-qty">สั่งครั้งละ</label>
              <input
                id="edit-qty"
                className="input"
                type="number"
                min="0"
                step="0.001"
                value={form.reorderQuantity}
                onChange={set('reorderQuantity')}
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="w-4 h-4 accent-[var(--color-brand)]"
              checked={form.isPerishable}
              onChange={set('isPerishable')}
            />
            เป็นของสด — ต้องระบุวันหมดอายุตอนรับเข้า และเตือนก่อนหมดอายุ
          </label>

          {form.isPerishable ? (
            <div className="field mb-0">
              <label className="label" htmlFor="edit-alert">เตือนล่วงหน้าก่อนหมดอายุ (วัน)</label>
              <input
                id="edit-alert"
                className="input"
                type="number"
                min="0"
                max="365"
                value={form.expiryAlertDays}
                onChange={set('expiryAlertDays')}
              />
            </div>
          ) : null}

          <div className="field mb-0">
            <label className="label" htmlFor="edit-sku">รหัสวัตถุดิบ</label>
            <input id="edit-sku" className="input" value={form.sku} onChange={set('sku')} />
            <p className="hint">ห้ามซ้ำกับรายการอื่นในบริษัทเดียวกัน</p>
          </div>

          <div className="field mb-0">
            <label className="label" htmlFor="edit-notes">หมายเหตุ</label>
            <textarea
              id="edit-notes"
              className="input"
              rows={2}
              value={form.notes}
              onChange={set('notes')}
            />
          </div>

          {/*
            ปิดการใช้งานแทนการลบ — ล็อต การเบิกใช้ และต้นทุนของออเดอร์ที่ปิดไปแล้ว
            ยังอ้างถึงรายการนี้อยู่ ปิดแล้วแค่ไม่ถูกเสนอให้เลือกในงานใหม่
          */}
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="w-4 h-4 accent-[var(--color-brand)]"
              checked={form.isActive}
              onChange={set('isActive')}
            />
            เปิดใช้งาน — ปิดแล้วจะไม่ถูกเสนอให้เลือกในงานใหม่ แต่ประวัติยังอยู่ครบ
          </label>
        </div>

        <div className="flex justify-end gap-2 px-4 py-3 border-t border-[var(--color-line)]">
          <button type="button" className="btn btn-ghost" onClick={onClose}>ยกเลิก</button>
          {unitChanged && stock > 0 ? (
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy || !form.name.trim()}
              onClick={(e) => submit(e, { confirmUnitChange: true })}
            >
              {busy ? <LoaderCircle size={16} className="animate-spin" /> : null}
              ยืนยันเปลี่ยนหน่วย
            </button>
          ) : (
            <button className="btn btn-primary" disabled={busy || !form.name.trim()}>
              {busy ? <LoaderCircle size={16} className="animate-spin" /> : null}
              บันทึก
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

/**
 * เพิ่มวัตถุดิบชนิดใหม่
 *
 * เดิมเพิ่มได้แค่ในฐานข้อมูล ทำให้ซื้อของที่ไม่เคยมีในระบบแล้วบันทึกรับเข้าไม่ได้เลย
 *
 * รหัส (SKU) เว้นว่างได้ ให้ระบบตั้งต่อจากเลขล่าสุดให้ — คนกรอกเองมักตั้งซ้ำของเดิม
 * แล้วเจอ error ที่อ่านไม่ออกว่าต้องแก้ตรงไหน
 */
function NewMaterialDialog({ categories, onClose, onDone }) {
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    name: '',
    sku: '',
    baseUnit: 'kg',
    categoryId: '',
    reorderPoint: '',
    reorderQuantity: '',
    expiryAlertDays: '3',
    isPerishable: true,
    notes: '',
  });

  const set = (key) => (e) => {
    const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    setForm((f) => ({ ...f, [key]: value }));
  };

  async function submit(event) {
    event.preventDefault();
    if (!form.name.trim()) return;
    setBusy(true);
    try {
      const res = await fetch('/api/catering/materials', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...form,
          categoryId: form.categoryId || null,
          reorderPoint: form.reorderPoint || 0,
          reorderQuantity: form.reorderQuantity || 0,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'เพิ่มวัตถุดิบไม่สำเร็จ');
        return;
      }
      toast.success(`เพิ่ม "${body.material.name}" แล้ว (${body.material.sku})`);
      onDone();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-2xl bg-[var(--color-surface)] shadow-xl"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--color-line)]">
          <h3 className="font-semibold">เพิ่มวัตถุดิบใหม่</h3>
          <button type="button" className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className="field mb-0">
            <label className="label" htmlFor="mat-name">ชื่อวัตถุดิบ *</label>
            <input
              id="mat-name"
              className="input"
              placeholder="เช่น หมูสามชั้น · น้ำมันพืช · กล่องข้าว"
              value={form.name}
              onChange={set('name')}
              autoFocus
              required
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="field mb-0">
              <label className="label" htmlFor="mat-unit">หน่วยนับ *</label>
              <select id="mat-unit" className="input" value={form.baseUnit} onChange={set('baseUnit')}>
                {BASE_UNITS.map((u) => (
                  <option key={u.value} value={u.value}>{u.label}</option>
                ))}
              </select>
            </div>
            <div className="field mb-0">
              <label className="label" htmlFor="mat-cat">หมวดหมู่</label>
              <select id="mat-cat" className="input" value={form.categoryId} onChange={set('categoryId')}>
                <option value="">ไม่ระบุ</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="field mb-0">
              <label className="label" htmlFor="mat-reorder">จุดสั่งซื้อ</label>
              <input
                id="mat-reorder"
                className="input"
                type="number"
                min="0"
                step="0.001"
                placeholder="0"
                value={form.reorderPoint}
                onChange={set('reorderPoint')}
              />
              <p className="hint">เหลือน้อยกว่านี้จะขึ้นเตือนว่าถึงเวลาสั่งซื้อ</p>
            </div>
            <div className="field mb-0">
              <label className="label" htmlFor="mat-qty">สั่งครั้งละ</label>
              <input
                id="mat-qty"
                className="input"
                type="number"
                min="0"
                step="0.001"
                placeholder="0"
                value={form.reorderQuantity}
                onChange={set('reorderQuantity')}
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="w-4 h-4 accent-[var(--color-brand)]"
              checked={form.isPerishable}
              onChange={set('isPerishable')}
            />
            เป็นของสด — ต้องระบุวันหมดอายุตอนรับเข้า และเตือนก่อนหมดอายุ
          </label>

          {form.isPerishable ? (
            <div className="field mb-0">
              <label className="label" htmlFor="mat-alert">เตือนล่วงหน้าก่อนหมดอายุ (วัน)</label>
              <input
                id="mat-alert"
                className="input"
                type="number"
                min="0"
                max="365"
                value={form.expiryAlertDays}
                onChange={set('expiryAlertDays')}
              />
            </div>
          ) : null}

          <div className="field mb-0">
            <label className="label" htmlFor="mat-sku">รหัสวัตถุดิบ (ไม่บังคับ)</label>
            <input
              id="mat-sku"
              className="input"
              placeholder="เว้นว่างให้ระบบตั้งให้ เช่น MAT-0096"
              value={form.sku}
              onChange={set('sku')}
            />
          </div>

          <div className="field mb-0">
            <label className="label" htmlFor="mat-notes">หมายเหตุ</label>
            <textarea
              id="mat-notes"
              className="input"
              rows={2}
              placeholder="เช่น ยี่ห้อที่ใช้ประจำ หรือร้านที่สั่ง"
              value={form.notes}
              onChange={set('notes')}
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 px-4 py-3 border-t border-[var(--color-line)]">
          <button type="button" className="btn btn-ghost" onClick={onClose}>ยกเลิก</button>
          <button className="btn btn-primary" disabled={busy || !form.name.trim()}>
            {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Plus size={16} />}
            เพิ่มวัตถุดิบ
          </button>
        </div>
      </form>
    </div>
  );
}

// ---------- ตัดสต๊อกด้วยมือ ---------------------------------------------------

/**
 * ตัดของออกจากคลังโดยไม่ผูกกับออเดอร์
 *
 * บังคับเลือกเหตุผลเสมอ และบางเหตุผล (โอนไปสาขา · ปรับยอดหลังนับ · อื่น ๆ) ยังต้อง
 * พิมพ์รายละเอียดเพิ่ม — ของที่หายจากคลังโดยไม่มีคำอธิบายคือจุดที่ทำให้ยอดคงเหลือ
 * กับของจริงเริ่มไม่ตรงกัน แล้วไล่ย้อนทีหลังไม่ได้ว่าหายตอนไหน
 *
 * ระบบหยิบล็อตแบบ FEFO ให้เอง คนตัดจึงไม่ต้องเลือกล็อตเอง (และไม่ต้องรู้ว่ามีกี่ล็อต)
 */
function IssueDialog({ material, reasons, onClose, onDone }) {
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ quantity: '', reason: 'kitchen_use', note: '' });

  const stock = Number(material.totalStock ?? 0);
  const quantity = Number(form.quantity);
  const spec = reasons[form.reason];
  const over = Number.isFinite(quantity) && quantity > stock;
  const needsNote = spec?.needsNote && !form.note.trim();

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/catering/inventory', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'issue',
          materialId: material.id,
          quantity: Number(form.quantity),
          reason: form.reason,
          note: form.note,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'ตัดสต๊อกไม่สำเร็จ');
        return;
      }
      toast.success(body.message ?? 'ตัดสต๊อกแล้ว');
      onDone();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`ตัดสต๊อก — ${material.name}`}
      subtitle={`คงเหลือ ${stock} ${material.baseUnit}${
        material.avgCost ? ` · ต้นทุนเฉลี่ย ${formatBaht(material.avgCost)}/${material.baseUnit}` : ''
      }`}
      onClose={onClose}
    >
      <form onSubmit={submit} className="space-y-4">
        <Field label={`จำนวนที่ตัดออก (${material.baseUnit})`} required>
          <input
            type="number"
            min="0"
            step="0.001"
            className={`input tnum text-end ${over ? 'border-[var(--color-danger)]' : ''}`}
            value={form.quantity}
            onChange={(e) => setForm((f) => ({ ...f, quantity: e.target.value }))}
            required
            autoFocus
          />
          {over ? (
            <p className="hint text-[var(--color-danger)]">
              เกินของที่เหลือในคลัง ({stock} {material.baseUnit})
            </p>
          ) : null}
        </Field>

        <Field label="เหตุผล" required hint="ระบบจะหยิบล็อตที่ใกล้หมดอายุก่อนให้อัตโนมัติ (FEFO)">
          <select
            className="select"
            value={form.reason}
            onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))}
          >
            {Object.entries(reasons).map(([key, r]) => (
              <option key={key} value={key}>
                {r.label}
              </option>
            ))}
          </select>
        </Field>

        <Field
          label={`รายละเอียดเพิ่มเติม${spec?.needsNote ? ' *' : ''}`}
          hint={
            spec?.needsNote
              ? 'เหตุผลนี้ต้องระบุรายละเอียด เพื่อให้คนอ่านย้อนหลังเข้าใจว่าของหายไปไหน'
              : 'เช่น ใช้ทำเมนูอะไร ใครเป็นคนเบิก'
          }
        >
          <textarea
            className="textarea"
            rows={2}
            value={form.note}
            onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
          />
        </Field>

        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            ยกเลิก
          </button>
          <button
            type="submit"
            className="btn btn-primary btn-sm"
            disabled={busy || over || needsNote || !form.quantity}
          >
            {busy ? <LoaderCircle size={14} className="animate-spin" /> : <PackageMinus size={14} />}
            ตัดสต๊อก
          </button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * วันหมดอายุที่ใกล้ที่สุดของวัตถุดิบหนึ่งตัว (จากล็อตที่ยังมีของเหลือ)
 *
 * แสดงวันที่คู่กับจำนวนวันที่เหลือ เพราะสองอย่างตอบคนละคำถาม: วันที่ใช้วางแผน
 * ว่าจะเอาไปลงงานไหน ส่วนจำนวนวันบอกว่าต้องรีบแค่ไหน ณ ตอนนี้
 */
function ExpiryCell({ date }) {
  if (!date) return <span className="text-[var(--color-ink-muted)]">-</span>;
  const daysLeft = Math.ceil((new Date(date) - new Date()) / 86_400_000);
  return (
    <span className="flex items-center gap-1.5">
      {formatDateTh(date)}
      <SeverityBadge daysLeft={daysLeft} />
    </span>
  );
}

/** ระดับความเร่งด่วนตามที่ระบบเดิมใช้ในรายงาน expiry_alerts */
function SeverityBadge({ daysLeft }) {
  if (daysLeft < 0) return <span className="badge badge-danger">หมดอายุแล้ว</span>;
  if (daysLeft === 0) return <span className="badge badge-danger">หมดวันนี้</span>;
  if (daysLeft <= 3) return <span className="badge badge-warn">เหลือ {daysLeft} วัน</span>;
  return <span className="badge badge-neutral">เหลือ {daysLeft} วัน</span>;
}

// ---------- รับวัตถุดิบเข้าคลัง --------------------------------------------

function ReceiveDialog({ material, onClose, onDone }) {
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    quantity: '',
    unitCost: '',
    receivedDate: toISODate(new Date()),
    expiryDate: '',
    externalLotNumber: '',
    notes: '',
  });

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const total = (Number(form.quantity) || 0) * (Number(form.unitCost) || 0);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/catering/inventory', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'receive',
          materialId: material.id,
          ...form,
          quantity: Number(form.quantity),
          unitCost: Number(form.unitCost),
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'รับเข้าไม่สำเร็จ');
        return;
      }
      toast.success(body.message);
      onDone();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`รับเข้า — ${material.name}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={`จำนวน (${material.baseUnit})`} required>
            <input
              type="number"
              min="0.001"
              step="0.001"
              className="input tnum text-end"
              value={form.quantity}
              onChange={set('quantity')}
              required
              autoFocus
            />
          </Field>
          <Field label="ราคาต่อหน่วย" required hint={total > 0 ? `รวม ${formatBaht(total)}` : undefined}>
            <input
              type="number"
              min="0"
              step="0.01"
              className="input tnum text-end"
              value={form.unitCost}
              onChange={set('unitCost')}
              required
            />
          </Field>
          <Field label="วันที่รับ">
            <input type="date" className="input" value={form.receivedDate} onChange={set('receivedDate')} />
          </Field>
          <Field
            label="วันหมดอายุ"
            required={material.isPerishable}
            hint={material.isPerishable ? 'ของสดต้องระบุ — ระบบใช้เรียงลำดับการหยิบใช้ (FEFO)' : 'ไม่บังคับ'}
          >
            <input
              type="date"
              className="input"
              value={form.expiryDate}
              onChange={set('expiryDate')}
              required={material.isPerishable}
            />
          </Field>
          <Field label="เลขล็อตของผู้ขาย">
            <input className="input" value={form.externalLotNumber} onChange={set('externalLotNumber')} />
          </Field>
          <Field label="หมายเหตุ">
            <input className="input" value={form.notes} onChange={set('notes')} />
          </Field>
        </div>

        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            ยกเลิก
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? <LoaderCircle size={16} className="animate-spin" /> : <PackagePlus size={16} />}
            รับเข้าคลัง
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---------- ล็อตและประวัติของวัตถุดิบหนึ่งตัว -------------------------------

function MaterialDialog({ materialId, canManage, onClose, onChanged }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('lots');
  const [acting, setActing] = useState(null); // { lot, mode: 'waste'|'adjust' }
  /** รายการเคลื่อนไหวที่กำลังกางฟอร์มแก้อยู่ — เก็บเป็น id */
  const [editingMove, setEditingMove] = useState(null);
  /** ล็อตที่กำลังกางฟอร์มต่ออายุอยู่ */
  const [extending, setExtending] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/catering/inventory?materialId=${materialId}`);
      const body = await res.json();
      if (res.ok) setData(body);
    } finally {
      setLoading(false);
    }
  }, [materialId]);

  useEffect(() => {
    load();
  }, [load]);

  const material = data?.material;

  return (
    <Modal
      title={material ? `${material.name} · ${material.sku}` : 'กำลังโหลด…'}
      subtitle={
        material
          ? `คงเหลือ ${Number(material.totalStock)} ${material.baseUnit} · มูลค่า ${formatBaht(material.totalStockValue, { decimals: 0 })}`
          : undefined
      }
      onClose={onClose}
      wide
    >
      {loading ? (
        <p className="flex items-center gap-2 text-sm text-[var(--color-ink-muted)] py-6 justify-center">
          <LoaderCircle size={16} className="animate-spin" /> กำลังโหลด…
        </p>
      ) : (
        <div className="space-y-4">
          <div className="flex gap-1 border-b border-[var(--color-line)]">
            {[
              { key: 'lots', label: `ล็อต (${data.lots.length})` },
              { key: 'movements', label: `ประวัติ (${data.movements.length})` },
            ].map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px ${
                  tab === t.key
                    ? 'border-[var(--color-brand)] text-[var(--color-brand)]'
                    : 'border-transparent text-[var(--color-ink-soft)]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {tab === 'lots' ? (
            data.lots.length === 0 ? (
              <EmptyState icon="Package" title="ยังไม่มีล็อตในคลัง" />
            ) : (
              <ul className="space-y-2">
                {data.lots.map((lot) => {
                  const days = lot.expiryDate
                    ? Math.ceil((new Date(lot.expiryDate) - new Date()) / 86_400_000)
                    : null;
                  return (
                    <li
                      key={lot.id}
                      className="rounded-lg border border-[var(--color-line)] p-3 flex flex-wrap items-center gap-3"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium tnum">{lot.lotNumber}</span>
                        <span className="block text-xs text-[var(--color-ink-muted)]">
                          รับเมื่อ {formatDateTh(lot.receivedDate)}
                          {lot.supplier?.name ? ` · ${lot.supplier.name}` : ''}
                          {lot.expiryDate ? ` · หมดอายุ ${formatDateTh(lot.expiryDate)}` : ''}
                        </span>
                      </span>

                      {days != null ? <SeverityBadge daysLeft={days} /> : null}
                      <span className={`badge ${lot.status === 'active' ? 'badge-ok' : 'badge-neutral'}`}>
                        {lot.status === 'active' ? 'ใช้ได้' : lot.status === 'depleted' ? 'หมดแล้ว' : lot.status}
                      </span>

                      <span className="text-end">
                        <span className="block text-sm tnum font-medium">
                          {Number(lot.remainingQuantity)} / {Number(lot.initialQuantity)}{' '}
                          {material.baseUnit}
                        </span>
                        <span className="block text-xs text-[var(--color-ink-muted)] tnum">
                          {formatBaht(lot.unitCost, { symbol: false })}/{material.baseUnit}
                        </span>
                      </span>

                      {canManage && Number(lot.remainingQuantity) > 0 ? (
                        <span className="flex gap-1">
                          {/* ต่ออายุได้เฉพาะล็อตที่ระบุวันหมดอายุไว้ — ของแห้งไม่มีวันหมดอายุ
                              จึงไม่มีอะไรให้ต่อ */}
                          {lot.expiryDate ? (
                            <button
                              className={`btn btn-ghost btn-sm ${
                                days != null && days < 0 ? 'text-[var(--color-danger)]' : ''
                              }`}
                              onClick={() => setExtending(extending === lot.id ? null : lot.id)}
                              title="ต่ออายุวันหมดอายุ"
                            >
                              <CalendarPlus size={14} />
                            </button>
                          ) : null}
                          <button
                            className="btn btn-ghost btn-sm"
                            onClick={() => setActing({ lot, mode: 'waste' })}
                            title="ตัดของเสีย"
                          >
                            <Trash2 size={14} />
                          </button>
                          <button
                            className="btn btn-ghost btn-sm"
                            onClick={() => setActing({ lot, mode: 'adjust' })}
                            title="ปรับยอดตามการนับจริง"
                          >
                            <Scale size={14} />
                          </button>
                        </span>
                      ) : null}

                      {extending === lot.id ? (
                        <ExtendExpiryForm
                          lot={lot}
                          options={data.expiryExtendDays}
                          onClose={() => setExtending(null)}
                          onSaved={() => {
                            setExtending(null);
                            load();
                            onChanged?.();
                          }}
                        />
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )
          ) : data.movements.length === 0 ? (
            <EmptyState icon="History" title="ยังไม่มีการเคลื่อนไหว" />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>เมื่อ</th>
                    <th>ประเภท</th>
                    <th>ล็อต</th>
                    <th className="num">จำนวน</th>
                    <th className="num">ต้นทุน/หน่วย</th>
                    <th>หมายเหตุ</th>
                    {canManage ? <th style={{ width: '2.5rem' }} /> : null}
                  </tr>
                </thead>
                <tbody>
                  {data.movements.map((m) => {
                    const qty = Number(m.quantity);
                    /**
                     * แก้ได้เฉพาะรายการที่คนคีย์เองล้วน ๆ — เบิกใช้ผูกกับต้นทุนออเดอร์
                     * และของเสียผูกกับใบบันทึกของเสีย แก้ตรงนี้จะทำให้สองที่ไม่ตรงกัน
                     * (กติกาชุดเดียวกับฝั่งเซิร์ฟเวอร์ ดู EDITABLE_MOVEMENTS)
                     */
                    const editable = ['receive', 'adjust_in', 'adjust_out'].includes(m.movementType);
                    return [
                      <tr key={m.id}>
                        <td className="text-xs whitespace-nowrap">{formatDateTimeTh(m.createdAt)}</td>
                        <td className="text-sm">
                          {MOVEMENT_TYPES[m.movementType]?.label ?? m.movementType}
                        </td>
                        <td className="text-xs tnum">{m.lot?.lotNumber}</td>
                        <td className="num tnum">
                          <span
                            className={
                              qty > 0 ? 'text-[var(--color-ok)]' : 'text-[var(--color-danger)]'
                            }
                          >
                            {qty > 0 ? '+' : ''}
                            {qty}
                          </span>
                        </td>
                        <td className="num tnum">
                          {m.unitCostSnapshot ? formatBaht(m.unitCostSnapshot, { symbol: false }) : '-'}
                        </td>
                        <td className="text-xs max-w-48">
                          <span className="block truncate">
                            {[m.performedBy, m.notes].filter(Boolean).join(' · ') || '-'}
                          </span>
                        </td>
                        {canManage ? (
                          <td className="text-end">
                            {editable ? (
                              <button
                                className="p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-brand)]"
                                onClick={() => setEditingMove(editingMove === m.id ? null : m.id)}
                                aria-label="แก้ไขรายการนี้"
                              >
                                <Pencil size={14} />
                              </button>
                            ) : null}
                          </td>
                        ) : null}
                      </tr>,
                      canManage && editable && editingMove === m.id ? (
                        <tr key={`${m.id}-edit`}>
                          <td colSpan={99} className="bg-[var(--color-surface-muted)]">
                            <MovementEditForm
                              movement={m}
                              unit={material?.baseUnit}
                              onClose={() => setEditingMove(null)}
                              onSaved={() => {
                                setEditingMove(null);
                                load();
                                onChanged?.();
                              }}
                            />
                          </td>
                        </tr>
                      ) : null,
                    ];
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {acting ? (
        <LotActionDialog
          lot={acting.lot}
          mode={acting.mode}
          unit={material?.baseUnit}
          onClose={() => setActing(null)}
          onDone={() => {
            setActing(null);
            load();
            onChanged?.();
          }}
        />
      ) : null}
    </Modal>
  );
}

/**
 * ต่ออายุล็อต — เลือกจำนวนวันจากรายการ
 *
 * ต่อจาก **วันหมดอายุเดิม** ไม่ใช่จากวันนี้ ล็อตที่หมดอายุไปแล้ว 3 วันแล้วต่อ 1 วัน
 * จึงยังถือว่าหมดอายุอยู่ — คนกดต้องเลือกจำนวนวันที่สะท้อนอายุจริงของของ ไม่ใช่
 * กดปุ่มเดียวให้ผ่าน ๆ วันใหม่ที่ได้จึงแสดงให้เห็นก่อนกดยืนยันเสมอ
 */
function ExtendExpiryForm({ lot, options, onClose, onSaved }) {
  const days = options?.length > 0 ? options : [1, 2, 3, 5, 7, 14, 30];
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ days: String(days[0]), reason: '' });

  const preview = (() => {
    const d = new Date(lot.expiryDate);
    d.setDate(d.getDate() + Number(form.days));
    return d;
  })();
  const stillExpired = preview < new Date(new Date().setHours(0, 0, 0, 0));

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/catering/inventory', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'extendExpiry',
          lotId: lot.id,
          days: Number(form.days),
          reason: form.reason,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? 'ต่ออายุไม่สำเร็จ');
        return;
      }
      toast.success(data.message ?? 'ต่ออายุแล้ว');
      onSaved();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={save}
      className="w-full mt-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-muted)] p-3 space-y-3"
    >
      <p className="text-sm font-semibold">
        ต่ออายุล็อต {lot.lotNumber}{' '}
        <span className="font-normal text-[var(--color-ink-muted)]">
          (เดิม {formatDateTh(lot.expiryDate)})
        </span>
      </p>

      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="ต่ออีก" required>
          <select
            className="select"
            value={form.days}
            onChange={(e) => setForm((f) => ({ ...f, days: e.target.value }))}
          >
            {days.map((d) => (
              <option key={d} value={d}>
                {d} วัน
              </option>
            ))}
          </select>
        </Field>

        <Field label="วันหมดอายุใหม่">
          <input className="input" value={formatDateTh(preview)} readOnly />
        </Field>

        <Field label="เหตุผล" required>
          <input
            className="input"
            placeholder="เช่น คีย์วันผิดตอนรับเข้า · แช่แข็งไว้ ตรวจแล้วยังใช้ได้"
            value={form.reason}
            onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))}
            required
          />
        </Field>
      </div>

      {/* บอกตรง ๆ เมื่อต่อแล้วยังไม่พ้นวันหมดอายุ — ไม่งั้นกดแล้วยังเบิกไม่ได้
          จะนึกว่าปุ่มไม่ทำงาน */}
      {stillExpired ? (
        <p className="text-xs text-[var(--color-warn)]">
          ต่อเท่านี้แล้ววันหมดอายุยังอยู่ก่อนวันนี้ — ยังเบิกไปทำอาหารไม่ได้ เลือกจำนวนวันให้มากขึ้น
        </p>
      ) : null}

      <p className="text-xs text-[var(--color-ink-muted)]">
        การต่ออายุถูกบันทึกไว้ในหมายเหตุของล็อตและประวัติระบบ ว่าใครต่อจากวันไหนเป็นวันไหน เพราะอะไร
      </p>

      <div className="flex justify-end gap-2">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} disabled={busy}>
          ยกเลิก
        </button>
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
          {busy ? <LoaderCircle size={14} className="animate-spin" /> : <CalendarPlus size={14} />}{' '}
          ต่ออายุ
        </button>
      </div>
    </form>
  );
}

/**
 * แก้รายการรับเข้า / ปรับยอด ที่บันทึกไปแล้ว
 *
 * กางใต้แถวของรายการนั้นแทนกล่องซ้อน เพราะคนแก้ต้องเห็นรายการอื่นในประวัติไปด้วย
 * เพื่อเทียบว่ายอดคงเหลือควรเป็นเท่าไร — กล่องซ้อนจะบังตารางทั้งหมด
 *
 * ยอดคงเหลือของล็อตถูกขยับตาม **ส่วนต่าง** ของจำนวน ไม่ใช่เขียนทับ ของที่ถูกเบิก
 * ออกไปหลังจากนั้นแล้วจึงไม่หายไปจากบัญชี (คิดที่ฝั่งเซิร์ฟเวอร์ ดู editStockMovement)
 */
function MovementEditForm({ movement, unit, onClose, onSaved }) {
  const isReceive = movement.movementType === 'receive';
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    // จำนวนกรอกเป็นค่าบวกเสมอ ทิศทางมาจากประเภทของรายการ (ปรับลด = ติดลบ)
    quantity: String(Math.abs(Number(movement.quantity))),
    unitCost: movement.unitCostSnapshot == null ? '' : String(Number(movement.unitCostSnapshot)),
    notes: movement.notes ?? '',
    reason: '',
  });
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/catering/inventory', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'editMovement',
          movementId: movement.id,
          quantity: form.quantity,
          // ราคาแก้ได้เฉพาะรายการรับเข้า — ปรับยอดใช้ราคาของล็อตอยู่แล้ว
          ...(isReceive ? { unitCost: form.unitCost } : {}),
          notes: form.notes,
          reason: form.reason,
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
    <form onSubmit={save} className="p-4 space-y-3">
      <p className="text-sm font-semibold">
        แก้รายการ {MOVEMENT_TYPES[movement.movementType]?.label ?? movement.movementType} ·{' '}
        <span className="tnum font-normal text-[var(--color-ink-muted)]">
          {movement.lot?.lotNumber}
        </span>
      </p>

      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={`จำนวน (${unit ?? 'หน่วย'})`} required>
          <input
            type="number"
            min="0.001"
            step="0.001"
            className="input tnum text-end"
            value={form.quantity}
            onChange={set('quantity')}
            required
          />
        </Field>

        {isReceive ? (
          <Field
            label="ต้นทุน/หน่วย"
            hint="เปลี่ยนราคาของล็อตนี้ — ต้นทุนของออเดอร์ที่เบิกไปแล้วยังเป็นราคาเดิม"
          >
            <input
              type="number"
              min="0"
              step="0.0001"
              className="input tnum text-end"
              value={form.unitCost}
              onChange={set('unitCost')}
            />
          </Field>
        ) : (
          <Field label="ต้นทุน/หน่วย" hint="ใช้ราคาของล็อต แก้ที่รายการรับเข้า">
            <input className="input tnum text-end" value={form.unitCost} readOnly />
          </Field>
        )}

        <Field label="หมายเหตุ">
          <input className="input" value={form.notes} onChange={set('notes')} />
        </Field>

        <div className="sm:col-span-3">
          <Field label="เหตุผลที่แก้" required hint="บันทึกลงประวัติระบบว่าใครแก้อะไรเพราะอะไร">
            <input
              className="input"
              placeholder="เช่น ใส่จำนวนผิด · คีย์ราคาผิดหลัก"
              value={form.reason}
              onChange={set('reason')}
              required
            />
          </Field>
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

function LotActionDialog({ lot, mode, unit, onClose, onDone }) {
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    quantity: '',
    reason: '',
    wasteType: mode === 'waste' ? 'spoilage' : '',
    direction: 'out',
  });

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/catering/inventory', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: mode === 'waste' ? 'waste' : 'adjust',
          lotId: lot.id,
          ...form,
          quantity: Number(form.quantity),
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'ทำรายการไม่สำเร็จ');
        return;
      }
      toast.success(body.message);
      onDone();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={mode === 'waste' ? `ตัดของเสีย — ${lot.lotNumber}` : `ปรับยอด — ${lot.lotNumber}`}
      subtitle={`คงเหลือ ${Number(lot.remainingQuantity)} ${unit}`}
      onClose={onClose}
    >
      <form onSubmit={submit} className="space-y-4">
        {mode === 'adjust' ? (
          <Field label="ทิศทาง">
            <select className="select" value={form.direction} onChange={set('direction')}>
              <option value="out">ปรับลด (นับได้น้อยกว่าในระบบ)</option>
              <option value="in">ปรับเพิ่ม (นับได้มากกว่าในระบบ)</option>
            </select>
          </Field>
        ) : null}

        <Field label={`จำนวน (${unit})`} required>
          <input
            type="number"
            min="0.001"
            step="0.001"
            max={mode === 'waste' || form.direction === 'out' ? Number(lot.remainingQuantity) : undefined}
            className="input tnum text-end"
            value={form.quantity}
            onChange={set('quantity')}
            required
            autoFocus
          />
        </Field>

        {mode === 'waste' || form.direction === 'out' ? (
          <Field
            label={mode === 'waste' ? 'ประเภทของเสีย' : 'ประเภทของเสีย (ถ้าเป็นของเสีย)'}
            required={mode === 'waste'}
            hint={mode === 'adjust' ? 'เว้นว่าง = ปรับสต๊อกเฉย ๆ ไม่ใช่ของเสีย' : undefined}
          >
            <select className="select" value={form.wasteType} onChange={set('wasteType')}>
              {mode === 'adjust' ? <option value="">ปรับสต๊อก (ไม่ใช่ของเสีย)</option> : null}
              {Object.entries(WASTE_TYPES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
        ) : null}

        <Field label="เหตุผล" required hint="อย่างน้อย 3 ตัวอักษร — คนที่มาตรวจทีหลังต้องเข้าใจ">
          <input className="input" value={form.reason} onChange={set('reason')} required minLength={3} />
        </Field>

        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            ยกเลิก
          </button>
          <button
            type="submit"
            className={`btn ${mode === 'waste' ? 'btn-danger' : 'btn-primary'}`}
            disabled={busy}
          >
            {busy ? <LoaderCircle size={16} className="animate-spin" /> : null}
            {mode === 'waste' ? 'ตัดของเสีย' : 'บันทึกการปรับยอด'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---------- ชิ้นส่วนร่วม ---------------------------------------------------

function Modal({ title, subtitle, onClose, wide, children }) {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-start justify-center overflow-y-auto p-4"
      role="dialog"
      aria-modal="true"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`card w-full my-8 ${wide ? 'max-w-3xl' : 'max-w-xl'}`}>
        <div className="card-header">
          <div className="min-w-0">
            <h3 className="card-title truncate">{title}</h3>
            {subtitle ? <p className="text-xs text-[var(--color-ink-muted)]">{subtitle}</p> : null}
          </div>
          <button
            className="p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]"
            onClick={onClose}
            aria-label="ปิด"
          >
            <X size={18} />
          </button>
        </div>
        <div className="card-body">{children}</div>
      </div>
    </div>
  );
}

function Field({ label, hint, required, children }) {
  return (
    <div className="field mb-0">
      <label className="label">
        {label} {required ? <span className="text-[var(--color-danger)]">*</span> : null}
      </label>
      {children}
      {hint ? <p className="hint">{hint}</p> : null}
    </div>
  );
}
