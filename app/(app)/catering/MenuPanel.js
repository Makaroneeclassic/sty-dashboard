'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import {
  ChartColumn,
  FolderPlus,
  LoaderCircle,
  Pencil,
  Plus,
  Search,
  Trash2,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { Card, EmptyState } from '@/components/ui';
import { formatBaht } from '@/lib/thai';
import { SALES_PERIODS, DEFAULT_PERIOD, marginOf } from '@/lib/catering-menu';

const EMPTY_MENU = {
  name: '',
  description: '',
  unitPrice: '',
  unitLabel: 'ชุด',
  servingSize: '',
  prepTimeMinutes: '',
  cookTimeMinutes: '',
  estimatedCost: '',
  categoryId: '',
  isActive: true,
};

/**
 * เมนู/เซตอาหาร — ทะเบียนเมนู และยอดขายรายเมนู
 *
 * สองส่วนอยู่หน้าเดียวกันโดยตั้งใจ: คนที่มาแก้ราคาเมนูคือคนเดียวกับที่อยากรู้ว่า
 * เมนูนั้นขายดีแค่ไหน การแยกเป็นสองหน้าทำให้ต้องสลับไปมาเพื่อตัดสินใจเรื่องเดียว
 */
export default function MenuPanel({ canManage, onChanged }) {
  const [view, setView] = useState('list'); // list | sales
  const [menus, setMenus] = useState(null);
  const [categories, setCategories] = useState([]);
  const [q, setQ] = useState('');
  const [categoryId, setCategoryId] = useState('all');
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(null);
  const [addingCategory, setAddingCategory] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // ขอทั้งเมนูที่เลิกใช้แล้วมาด้วย (all=1) — คนดูแลเมนูต้องเห็นว่ามีอะไรถูกปิดไว้บ้าง
      const res = await fetch('/api/catering/menus?all=1');
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'โหลดเมนูไม่สำเร็จ');
        return;
      }
      setMenus(body.menus ?? []);
      setCategories(body.categories ?? []);
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const query = q.trim().toLowerCase();
    return (menus ?? []).filter((m) => {
      if (categoryId !== 'all' && String(m.categoryId ?? '') !== categoryId) return false;
      if (!query) return true;
      return `${m.name} ${m.menuCode} ${m.description ?? ''}`.toLowerCase().includes(query);
    });
  }, [menus, q, categoryId]);

  async function remove(menu) {
    if (!confirm(`ลบเมนู "${menu.name}" ?\nถ้าเคยขายไปแล้ว ระบบจะปิดการใช้งานแทน เพื่อไม่ให้รายงานย้อนหลังพัง`)) return;
    try {
      const res = await fetch(`/api/catering/menus/${menu.id}`, { method: 'DELETE' });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'ลบไม่สำเร็จ');
        return;
      }
      toast.success(body.message ?? 'ลบเมนูแล้ว');
      load();
      onChanged?.();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    }
  }

  async function removeCategory(category) {
    if (!confirm(`ลบหมวด "${category.name}" ?\nเมนูในหมวดนี้จะกลายเป็นไม่มีหมวด ไม่ได้ถูกลบไปด้วย`)) return;
    try {
      const res = await fetch(`/api/catering/menu-categories?id=${category.id}`, { method: 'DELETE' });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'ลบหมวดไม่สำเร็จ');
        return;
      }
      toast.success(body.message ?? 'ลบหมวดแล้ว');
      if (String(categoryId) === String(category.id)) setCategoryId('all');
      load();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1 rounded-lg border border-[var(--color-line)] p-0.5">
          <button
            type="button"
            className={`btn btn-sm ${view === 'list' ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => setView('list')}
          >
            <UtensilsCrossed size={15} /> ทะเบียนเมนู
          </button>
          <button
            type="button"
            className={`btn btn-sm ${view === 'sales' ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => setView('sales')}
          >
            <ChartColumn size={15} /> ยอดขายรายเมนู
          </button>
        </div>

        {view === 'list' ? (
          <>
            <div className="relative flex-1 min-w-44">
              <Search size={15} className="absolute start-3 top-1/2 -translate-y-1/2 text-[var(--color-ink-muted)]" />
              <input
                className="input ps-9"
                placeholder="ค้นหาชื่อเมนูหรือรหัส…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>
            {canManage ? (
              <>
                <RelinkButton onDone={load} />
                <button className="btn btn-ghost btn-sm" onClick={() => setAddingCategory(true)}>
                  <FolderPlus size={15} /> เพิ่มหมวด
                </button>
                <button className="btn btn-primary btn-sm" onClick={() => setEditing({ ...EMPTY_MENU })}>
                  <Plus size={15} /> เพิ่มเมนู
                </button>
              </>
            ) : null}
          </>
        ) : null}
      </div>

      {view === 'sales' ? (
        <MenuSalesReport />
      ) : (
        <>
          {categories.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                className={`btn btn-sm ${categoryId === 'all' ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setCategoryId('all')}
              >
                ทุกหมวด
              </button>
              {categories.map((c) => (
                <span key={c.id} className="inline-flex items-center">
                  <button
                    type="button"
                    className={`btn btn-sm ${String(c.id) === categoryId ? 'btn-primary' : 'btn-ghost'}`}
                    onClick={() => setCategoryId(String(c.id))}
                  >
                    {c.name}
                  </button>
                  {canManage ? (
                    <button
                      type="button"
                      className="p-1 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
                      onClick={() => removeCategory(c)}
                      aria-label={`ลบหมวด ${c.name}`}
                    >
                      <X size={13} />
                    </button>
                  ) : null}
                </span>
              ))}
              <button
                type="button"
                className={`btn btn-sm ${categoryId === '' ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setCategoryId('')}
              >
                ไม่มีหมวด
              </button>
            </div>
          ) : null}

          <Card title={`เมนู (${filtered.length})`} bodyClass="">
            {loading ? (
              <p className="flex items-center gap-2 text-sm text-[var(--color-ink-muted)] py-6 justify-center">
                <LoaderCircle size={15} className="animate-spin" /> กำลังโหลด…
              </p>
            ) : filtered.length === 0 ? (
              <EmptyState
                icon="UtensilsCrossed"
                title={q || categoryId !== 'all' ? 'ไม่พบเมนูที่ตรงกับเงื่อนไข' : 'ยังไม่มีเมนูในทะเบียน'}
                description="เพิ่มเซตอาหารที่ขายประจำไว้ แล้วออเดอร์ที่เปิดจากใบเสนอราคาจะถูกผูกเข้ากับเมนูให้อัตโนมัติ — รายงานยอดขายรายเมนูจึงรวมได้ถูกต้อง"
              />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>เมนู</th>
                      <th>หมวด</th>
                      <th className="num">ราคาขาย</th>
                      <th className="num">ต้นทุน</th>
                      <th className="num">กำไร</th>
                      <th className="num">เคยขาย</th>
                      {canManage ? <th style={{ width: '6rem' }} /> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((m) => (
                      <tr key={m.id} className={m.isActive ? '' : 'opacity-60'}>
                        <td className="max-w-64">
                          <span className="block truncate font-medium">
                            {m.name}
                            {m.isActive ? null : <span className="badge badge-neutral ms-2">เลิกใช้</span>}
                          </span>
                          <span className="block text-xs text-[var(--color-ink-muted)] truncate">
                            {m.menuCode}
                            {m.servingSize ? ` · ${m.servingSize}` : ''}
                            {m.description ? ` · ${m.description}` : ''}
                          </span>
                        </td>
                        <td className="text-sm">{m.category?.name ?? '—'}</td>
                        <td className="num tnum font-medium">
                          {formatBaht(m.unitPrice, { decimals: 0 })}
                          <span className="text-xs text-[var(--color-ink-muted)]"> /{m.unitLabel}</span>
                        </td>
                        <td className="num tnum">
                          {m.estimatedCost != null ? formatBaht(m.estimatedCost, { decimals: 0 }) : '—'}
                        </td>
                        <td className="num tnum">
                          {m.estimatedMargin != null ? (
                            <span className={Number(m.estimatedMargin) < 20 ? 'text-[var(--color-warn)]' : 'text-[var(--color-ok)]'}>
                              {Number(m.estimatedMargin).toFixed(0)}%
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="num tnum">{m._count?.orderItems ?? 0}</td>
                        {canManage ? (
                          <td>
                            <div className="flex gap-1">
                              <button
                                className="p-1.5 text-[var(--color-ink-muted)] hover:text-[var(--color-brand)]"
                                onClick={() => setEditing(m)}
                                aria-label={`แก้ไข ${m.name}`}
                              >
                                <Pencil size={15} />
                              </button>
                              <button
                                className="p-1.5 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
                                onClick={() => remove(m)}
                                aria-label={`ลบ ${m.name}`}
                              >
                                <Trash2 size={15} />
                              </button>
                            </div>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}

      {editing ? (
        <MenuDialog
          menu={editing}
          categories={categories}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
            onChanged?.();
          }}
        />
      ) : null}

      {addingCategory ? (
        <CategoryDialog
          onClose={() => setAddingCategory(false)}
          onSaved={() => {
            setAddingCategory(false);
            load();
          }}
        />
      ) : null}
    </div>
  );
}

// ---------- ผูกออเดอร์เก่าเข้ากับเมนู ------------------------------------------

/**
 * ออเดอร์ที่เปิดไว้ก่อนมีทะเบียนเมนูไม่มี menuId ติดอยู่ รายงานจึงเห็นเป็นก้อนเดียว
 * ปุ่มนี้ให้ดูก่อนว่าจะผูกอะไรบ้าง (dry run) แล้วค่อยยืนยัน — แก้ข้อมูลเก่าเป็นร้อยแถว
 * โดยไม่ได้ดูก่อนคือสิ่งที่ไม่ควรบังคับให้ใครทำ
 */
function RelinkButton({ onDone }) {
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);

  async function run(dryRun) {
    setBusy(true);
    try {
      const res = await fetch('/api/catering/menus/relink', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ dryRun }),
      });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'ผูกเมนูย้อนหลังไม่สำเร็จ');
        return;
      }
      if (dryRun) {
        setPreview(body);
        if (body.matched === 0) {
          toast('ไม่พบรายการเก่าที่ชื่อตรงกับเมนูในทะเบียน', { icon: 'ℹ️' });
        }
        return;
      }
      toast.success(body.message);
      setPreview(null);
      onDone?.();
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button className="btn btn-ghost btn-sm" onClick={() => run(true)} disabled={busy}>
        {busy && !preview ? <LoaderCircle size={14} className="animate-spin" /> : null}
        ผูกออเดอร์เก่ากับเมนู
      </button>

      {preview ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/50 p-4" onMouseDown={() => setPreview(null)}>
          <div
            className="w-full max-w-lg max-h-[85dvh] overflow-y-auto rounded-xl bg-[var(--color-surface)] shadow-xl p-5 space-y-4"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div>
              <h3 className="font-semibold">ผูกออเดอร์เก่ากับเมนู</h3>
              <p className="text-sm text-[var(--color-ink-soft)]">
                ตรวจ {preview.scanned} รายการที่ยังไม่ผูกเมนู · จับคู่ได้ {preview.matched} รายการ
              </p>
            </div>

            {preview.preview?.length ? (
              <ul className="space-y-2">
                {preview.preview.map((p) => (
                  <li key={p.menuId} className="rounded-lg bg-[var(--color-surface-muted)] px-3 py-2 text-sm">
                    <p className="font-medium">
                      {p.menuName} — {p.lines} รายการ · {formatBaht(p.value, { decimals: 0 })}
                    </p>
                    <p className="text-xs text-[var(--color-ink-muted)] truncate">
                      เช่น {p.samples.join(' · ')}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-[var(--color-ink-muted)]">
                ไม่มีรายการเก่าที่ชื่อตรงกับเมนูในทะเบียน — ลองตั้งชื่อเมนูให้ตรงกับที่พิมพ์ในใบเสนอราคา
                แล้วกดตรวจอีกครั้ง
              </p>
            )}

            <div className="flex justify-end gap-2">
              <button className="btn btn-ghost btn-sm" onClick={() => setPreview(null)}>ปิด</button>
              {preview.matched > 0 ? (
                <button className="btn btn-primary btn-sm" onClick={() => run(false)} disabled={busy}>
                  {busy ? <LoaderCircle size={14} className="animate-spin" /> : null}
                  ยืนยันผูก {preview.matched} รายการ
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

// ---------- ฟอร์มเมนู ---------------------------------------------------------

function MenuDialog({ menu, categories, onClose, onSaved }) {
  const isNew = !menu?.id;
  const [form, setForm] = useState(() => ({
    ...EMPTY_MENU,
    ...menu,
    unitPrice: menu?.unitPrice != null ? String(Number(menu.unitPrice)) : '',
    estimatedCost: menu?.estimatedCost != null ? String(Number(menu.estimatedCost)) : '',
    prepTimeMinutes: menu?.prepTimeMinutes != null ? String(menu.prepTimeMinutes) : '',
    cookTimeMinutes: menu?.cookTimeMinutes != null ? String(menu.cookTimeMinutes) : '',
    categoryId: menu?.categoryId ? String(menu.categoryId) : '',
  }));
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  // กำไรคิดสดขณะพิมพ์ ด้วยฟังก์ชันเดียวกับที่เซิร์ฟเวอร์ใช้บันทึก ตัวเลขจึงตรงกันเสมอ
  const margin = marginOf({
    unitPrice: Number(form.unitPrice) || 0,
    estimatedCost: form.estimatedCost === '' ? null : Number(form.estimatedCost),
  });

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch(isNew ? '/api/catering/menus' : `/api/catering/menus/${menu.id}`, {
        method: isNew ? 'POST' : 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(form),
      });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'บันทึกไม่สำเร็จ');
        return;
      }
      toast.success(isNew ? 'เพิ่มเมนูแล้ว' : 'บันทึกเมนูแล้ว');
      onSaved?.(body.menu);
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/50 p-4" onMouseDown={onClose}>
      <div
        className="w-full max-w-xl max-h-[90dvh] overflow-y-auto rounded-xl bg-[var(--color-surface)] shadow-xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 p-5 border-b border-[var(--color-line)]">
          <div>
            <h3 className="font-semibold">{isNew ? 'เพิ่มเมนู / เซตอาหาร' : 'แก้ไขเมนู'}</h3>
            <p className="text-sm text-[var(--color-ink-soft)]">
              {isNew ? 'ระบบออกรหัสเมนูให้อัตโนมัติ' : menu.menuCode}
            </p>
          </div>
          <button className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>

        <form onSubmit={submit} className="p-5 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="field sm:col-span-2">
              <label className="label" htmlFor="mn-name">
                ชื่อเมนู <span className="text-[var(--color-danger)]">*</span>
              </label>
              <input
                id="mn-name"
                className="input"
                placeholder="เช่น ปิ่นโตชุดเล็ก (3 อย่าง)"
                value={form.name}
                onChange={set('name')}
                required
              />
              <p className="hint">
                ตั้งชื่อให้ตรงกับที่พิมพ์ในใบเสนอราคา ระบบจะจับคู่ให้อัตโนมัติตอนเปิดออเดอร์
              </p>
            </div>

            <div className="field">
              <label className="label" htmlFor="mn-cat">หมวด</label>
              <select id="mn-cat" className="select" value={form.categoryId} onChange={set('categoryId')}>
                <option value="">— ไม่มีหมวด —</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="label" htmlFor="mn-serving">ขนาด/จำนวนที่เสิร์ฟ</label>
              <input id="mn-serving" className="input" placeholder="เช่น 3 อย่าง · 1 ที่" value={form.servingSize ?? ''} onChange={set('servingSize')} />
            </div>

            <div className="field">
              <label className="label" htmlFor="mn-price">
                ราคาขายต่อหน่วย (บาท) <span className="text-[var(--color-danger)]">*</span>
              </label>
              <input id="mn-price" type="number" min="0" step="0.01" className="input tnum" value={form.unitPrice} onChange={set('unitPrice')} required />
            </div>
            <div className="field">
              <label className="label" htmlFor="mn-unit">หน่วยนับ</label>
              <input id="mn-unit" className="input" placeholder="ชุด / กล่อง / ที่" value={form.unitLabel} onChange={set('unitLabel')} />
            </div>

            <div className="field">
              <label className="label" htmlFor="mn-cost">ต้นทุนต่อหน่วย (บาท)</label>
              <input id="mn-cost" type="number" min="0" step="0.01" className="input tnum" placeholder="ไม่บังคับ" value={form.estimatedCost ?? ''} onChange={set('estimatedCost')} />
              <p className="hint">
                {margin != null ? `กำไรขั้นต้น ${margin}%` : 'กรอกแล้วระบบจะคิดกำไรขั้นต้นให้'}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="field">
                <label className="label" htmlFor="mn-prep">เวลาเตรียม (นาที)</label>
                <input id="mn-prep" type="number" min="0" className="input tnum" value={form.prepTimeMinutes ?? ''} onChange={set('prepTimeMinutes')} />
              </div>
              <div className="field">
                <label className="label" htmlFor="mn-cook">เวลาปรุง (นาที)</label>
                <input id="mn-cook" type="number" min="0" className="input tnum" value={form.cookTimeMinutes ?? ''} onChange={set('cookTimeMinutes')} />
              </div>
            </div>

            <div className="field sm:col-span-2">
              <label className="label" htmlFor="mn-desc">รายละเอียด</label>
              <textarea
                id="mn-desc"
                className="textarea"
                placeholder="เช่น ข้าวสวย + กับข้าว 3 อย่าง + ผลไม้ตามฤดูกาล"
                value={form.description ?? ''}
                onChange={set('description')}
              />
            </div>

            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input
                type="checkbox"
                className="w-4 h-4 accent-[var(--color-brand)]"
                checked={Boolean(form.isActive)}
                onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))}
              />
              เปิดขายอยู่ (ปิดไว้ = ไม่ขึ้นในรายการตอนเปิดออเดอร์ แต่รายงานเดิมยังอยู่)
            </label>
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>ยกเลิก</button>
            <button className="btn btn-primary btn-sm" disabled={busy}>
              {busy ? <LoaderCircle size={15} className="animate-spin" /> : <UtensilsCrossed size={15} />}
              {isNew ? 'เพิ่มเมนู' : 'บันทึก'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function CategoryDialog({ onClose, onSaved }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/catering/menu-categories', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'เพิ่มหมวดไม่สำเร็จ');
        return;
      }
      toast.success('เพิ่มหมวดแล้ว');
      onSaved?.(body.category);
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/50 p-4" onMouseDown={onClose}>
      <form
        onSubmit={submit}
        className="w-full max-w-sm rounded-xl bg-[var(--color-surface)] shadow-xl p-5 space-y-4"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h3 className="font-semibold">เพิ่มหมวดเมนู</h3>
        <div className="field">
          <label className="label" htmlFor="cat-name">
            ชื่อหมวด <span className="text-[var(--color-danger)]">*</span>
          </label>
          <input
            id="cat-name"
            className="input"
            placeholder="เช่น ชุดปิ่นโต · อาหารว่าง · เครื่องดื่ม"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>ยกเลิก</button>
          <button className="btn btn-primary btn-sm" disabled={busy || !name.trim()}>
            {busy ? <LoaderCircle size={15} className="animate-spin" /> : <FolderPlus size={15} />}
            เพิ่มหมวด
          </button>
        </div>
      </form>
    </div>
  );
}

// ---------- ยอดขายรายเมนู -----------------------------------------------------

/**
 * รายงานยอดขายรายเมนู — ชุดตัวเลขเดียวกับที่ผู้ช่วย AI ได้รับไปวิเคราะห์
 *
 * แสดง "ครอบคลุมกี่ %" ไว้ด้วยเสมอ เพราะรายการที่ยังไม่ผูกเมนูจะทำให้อันดับ
 * เมนูขายดีเพี้ยน — คนอ่านต้องรู้ว่ากำลังดูภาพที่ครบแค่ไหน
 */
function MenuSalesReport() {
  const [period, setPeriod] = useState(DEFAULT_PERIOD);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    fetch(`/api/catering/menu-sales?period=${period}`)
      .then((r) => r.json())
      .then((b) => setData(b.error ? null : b))
      .catch(() => setData(null))
      .finally(() => setLoading(false));
  }, [period]);

  const maxRevenue = Math.max(1, ...(data?.series ?? []).map((s) => s.revenue));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1">
          {SALES_PERIODS.map((p) => (
            <button
              key={p.key}
              type="button"
              className={`btn btn-sm ${period === p.key ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => setPeriod(p.key)}
            >
              {p.label}
            </button>
          ))}
        </div>
        {data?.range ? (
          <span className="text-xs text-[var(--color-ink-muted)]">
            ช่วง {data.range.from} ถึง {data.range.to} · นับตามวันที่ต้องส่งอาหาร
            (งานที่จองไว้ล่วงหน้ายังไม่นับจนกว่าจะถึงวันทำจริง)
          </span>
        ) : null}
      </div>

      {loading ? (
        <p className="flex items-center gap-2 text-sm text-[var(--color-ink-muted)] py-8 justify-center">
          <LoaderCircle size={15} className="animate-spin" /> กำลังรวมยอด…
        </p>
      ) : !data || data.totals.revenue <= 0 ? (
        <Card>
          <EmptyState
            icon="ChartColumn"
            title="ยังไม่มียอดขายในช่วงนี้"
            description="เปิดออเดอร์ที่ผูกกับเมนูแล้วตัวเลขจะขึ้นที่นี่"
          />
        </Card>
      ) : (
        <>
          <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
            <SmallStat label="ยอดขายรวม" value={formatBaht(data.totals.revenue, { decimals: 0 })} />
            <SmallStat label="ออเดอร์" value={`${data.totals.orders} ใบ`} sub={`เฉลี่ย ${formatBaht(data.totals.avgPerOrder, { decimals: 0 })}/ใบ`} />
            <SmallStat label="จำนวนที่ขายได้" value={`${data.totals.quantity} หน่วย`} sub={`${data.totals.menus} เมนู`} />
            <SmallStat
              label="ผูกเมนูแล้ว"
              value={`${data.coverage.linkedPercent}%`}
              sub={data.coverage.unlinkedLines > 0 ? `อีก ${data.coverage.unlinkedLines} รายการยังไม่ผูก` : 'ครบทุกรายการ'}
              tone={data.coverage.linkedPercent < 80 ? 'warn' : 'ok'}
            />
          </div>

          <Card title="แนวโน้มยอดขาย">
            <ul className="space-y-1.5">
              {data.series.slice(-14).map((s) => (
                <li key={s.key} className="flex items-center gap-3 text-sm">
                  <span className="w-32 shrink-0 text-[var(--color-ink-soft)] truncate">{s.label}</span>
                  <span className="flex-1 h-4 rounded bg-[var(--color-surface-muted)] overflow-hidden">
                    <span
                      className="block h-full rounded bg-[var(--color-brand)]"
                      style={{ width: `${Math.max(2, (s.revenue / maxRevenue) * 100)}%` }}
                    />
                  </span>
                  <span className="w-28 text-end tnum shrink-0">{formatBaht(s.revenue, { decimals: 0 })}</span>
                  <span className="w-16 text-end tnum shrink-0 text-xs text-[var(--color-ink-muted)]">
                    {s.orders} ใบ
                  </span>
                </li>
              ))}
            </ul>
          </Card>

          <Card title="เมนูขายดี" bodyClass="">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th style={{ width: '3rem' }}>#</th>
                    <th>เมนู</th>
                    <th className="num">จำนวน</th>
                    <th className="num">ยอดขาย</th>
                    <th className="num">สัดส่วน</th>
                    <th className="num">ออเดอร์</th>
                    <th className="num">กำไรประเมิน</th>
                  </tr>
                </thead>
                <tbody>
                  {data.menus.map((m, i) => (
                    <tr key={m.menuId ?? 'unlinked'} className={m.menuId == null ? 'opacity-70' : ''}>
                      <td className="tnum text-[var(--color-ink-muted)]">{i + 1}</td>
                      <td className="max-w-64">
                        <span className="block truncate font-medium">{m.name}</span>
                        <span className="block text-xs text-[var(--color-ink-muted)]">
                          {[m.menuCode, m.categoryName].filter(Boolean).join(' · ') || 'ไม่ได้ผูกกับเมนูในทะเบียน'}
                        </span>
                      </td>
                      <td className="num tnum">{m.quantity}</td>
                      <td className="num tnum font-medium">{formatBaht(m.revenue, { decimals: 0 })}</td>
                      <td className="num tnum">{m.share}%</td>
                      <td className="num tnum">{m.orders}</td>
                      <td className="num tnum">
                        {m.estimatedProfit != null ? formatBaht(m.estimatedProfit, { decimals: 0 }) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <p className="text-xs text-[var(--color-ink-muted)]">
            ตัวเลขชุดนี้ถูกส่งให้ผู้ช่วย AI ด้วย — ถามที่หน้า “ผู้ช่วย AI” ได้เลย เช่น
            “เมนูไหนกำไรดีแต่ขายน้อย” หรือ “ยอดขายเดือนนี้เทียบเดือนก่อนเป็นอย่างไร”
          </p>
        </>
      )}
    </div>
  );
}

function SmallStat({ label, value, sub, tone }) {
  const color =
    tone === 'warn' ? 'text-[var(--color-warn)]' : tone === 'ok' ? 'text-[var(--color-ok)]' : '';
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className={`stat-value ${color}`}>{value}</span>
      {sub ? <span className="stat-sub">{sub}</span> : null}
    </div>
  );
}
