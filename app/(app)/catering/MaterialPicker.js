'use client';

import { useEffect, useMemo, useState } from 'react';
import { LoaderCircle, Plus, Search, Trash2 } from 'lucide-react';
import { formatBaht } from '@/lib/thai';

/**
 * เลือกวัตถุดิบหลายตัวพร้อมจำนวนที่ใช้
 *
 * ค้นหาจากรายการที่โหลดมาแล้วทั้งชุด (วัตถุดิบมีระดับร้อยรายการ) เพื่อให้พิมพ์แล้ว
 * เห็นผลทันทีตอนยืนอยู่หน้าครัว — ที่นั่นเน็ตช้าและมือเปื้อน ยิ่งกดน้อยยิ่งดี
 *
 * ยอดคงเหลือขึ้นข้างชื่อทุกตัว และตัวที่ใส่จำนวนเกินของที่มีจะขึ้นเตือนทันที
 * แทนที่จะปล่อยให้กดบันทึกแล้วเจอ error จากเซิร์ฟเวอร์
 *
 * ยอดที่ขึ้นคือ "ของที่เบิกได้จริง" ไม่ใช่ยอดคงเหลือทั้งหมด — ของที่หมดอายุแล้วยัง
 * นับเป็นสต๊อกอยู่แต่เบิกไปทำอาหารไม่ได้ เดิมหน้าจอขึ้นว่าเหลือพอแล้วพอกดตัดกลับ
 * ขึ้นว่าของไม่พอ ซึ่งอ่านแล้วเหมือนระบบพัง
 *
 * @param {string} [asOfDate] วันที่ทำอาหารจริง (YYYY-MM-DD) — ของที่ยังดีอยู่ ณ วันนั้น
 *   เบิกได้แม้วันนี้จะเลยวันหมดอายุแล้ว กติกาเดียวกับฝั่งเซิร์ฟเวอร์ (ดู consumeFefo)
 */
export default function MaterialPicker({ rows, onChange, showCost = true, asOfDate = null }) {
  const [materials, setMaterials] = useState([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const qs = new URLSearchParams({ perPage: '100' });
    if (asOfDate) qs.set('asOf', asOfDate);
    fetch(`/api/catering/inventory?${qs}`)
      .then((r) => (r.ok ? r.json() : { materials: [] }))
      .then((d) => setMaterials(d.materials ?? []))
      .catch(() => setMaterials([]))
      .finally(() => setLoading(false));
  }, [asOfDate]);

  /** ของที่เบิกได้จริง — ของหมดอายุถูกหักออกแล้วโดยฝั่งเซิร์ฟเวอร์ */
  const usableOf = (m) => Number(m?.usableStock ?? m?.totalStock ?? 0);

  const byId = useMemo(() => new Map(materials.map((m) => [m.id, m])), [materials]);

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    const chosen = new Set(rows.map((r) => Number(r.materialId)));
    return materials
      .filter((m) => !chosen.has(m.id))
      .filter((m) =>
        [m.name, m.sku, m.category?.name]
          .filter(Boolean)
          .some((f) => String(f).toLowerCase().includes(needle))
      )
      .slice(0, 8);
  }, [materials, query, rows]);

  const add = (material) => {
    onChange([...rows, { materialId: material.id, quantity: '' }]);
    setQuery('');
  };

  const setQuantity = (index, value) =>
    onChange(rows.map((row, i) => (i === index ? { ...row, quantity: value } : row)));

  return (
    <div className="space-y-3">
      <div className="relative">
        <Search size={15} className="absolute start-3 top-1/2 -translate-y-1/2 text-[var(--color-ink-muted)]" />
        <input
          className="input ps-9"
          placeholder={loading ? 'กำลังโหลดวัตถุดิบ…' : 'ค้นหาวัตถุดิบที่ใช้…'}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          disabled={loading}
        />
        {loading ? (
          <LoaderCircle size={15} className="absolute end-3 top-1/2 -translate-y-1/2 animate-spin text-[var(--color-ink-muted)]" />
        ) : null}

        {matches.length > 0 ? (
          <ul className="absolute z-10 mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] shadow-lg overflow-hidden">
            {matches.map((m) => (
              <li key={m.id}>
                <button
                  type="button"
                  onClick={() => add(m)}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2 text-start text-sm hover:bg-[var(--color-surface-muted)]"
                >
                  <span className="min-w-0">
                    <span className="block truncate">{m.name}</span>
                    <span className="block text-xs text-[var(--color-ink-muted)]">
                      {m.sku ?? '-'}
                      {m.category?.name ? ` · ${m.category.name}` : ''}
                    </span>
                  </span>
                  <span className="text-xs tnum shrink-0 text-end text-[var(--color-ink-muted)]">
                    <span className="block">
                      เหลือ {usableOf(m)} {m.baseUnit}
                    </span>
                    {Number(m.expiredStock) > 0 ? (
                      <span className="block text-[var(--color-danger)]">
                        หมดอายุ {Number(m.expiredStock)} {m.baseUnit}
                      </span>
                    ) : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {rows.length === 0 ? (
        <p className="text-xs text-[var(--color-ink-muted)]">
          ยังไม่ได้เลือกวัตถุดิบ — พิมพ์ค้นหาด้านบนแล้วกดเลือก
        </p>
      ) : (
        <ul className="space-y-2">
          {rows.map((row, index) => {
            const material = byId.get(Number(row.materialId));
            const stock = usableOf(material);
            const expired = Number(material?.expiredStock ?? 0);
            const used = Number(row.quantity);
            const over = Number.isFinite(used) && used > stock;

            return (
              <li key={row.materialId} className="flex items-center gap-2">
                <span className="min-w-0 flex-1">
                  <span className="block text-sm truncate">{material?.name ?? `#${row.materialId}`}</span>
                  <span className="block text-xs text-[var(--color-ink-muted)] tnum">
                    ใช้ได้ {stock} {material?.baseUnit}
                    {showCost && material?.avgCost
                      ? ` · ต้นทุนเฉลี่ย ${formatBaht(material.avgCost)}/${material.baseUnit}`
                      : ''}
                  </span>
                  {/* บอกตั้งแต่ตอนกรอกว่ามีของค้างที่เบิกไม่ได้ พร้อมทางออก —
                      ไม่ต้องรอให้กดตัดแล้วเจอ error ถึงจะรู้ */}
                  {expired > 0 ? (
                    <span className="block text-xs text-[var(--color-danger)] tnum">
                      มีของหมดอายุค้างอยู่ {expired} {material?.baseUnit} — เบิกไม่ได้ ให้ตัดเป็นของเสียในหน้าคลัง
                    </span>
                  ) : null}
                </span>

                <span className="w-28">
                  <input
                    type="number"
                    min="0"
                    step="0.001"
                    className={`input tnum text-end ${over ? 'border-[var(--color-danger)]' : ''}`}
                    placeholder="จำนวน"
                    value={row.quantity}
                    onChange={(e) => setQuantity(index, e.target.value)}
                  />
                </span>
                <span className="w-10 text-xs text-[var(--color-ink-muted)]">{material?.baseUnit}</span>

                <button
                  type="button"
                  className="p-1.5 rounded text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
                  onClick={() => onChange(rows.filter((_, i) => i !== index))}
                  aria-label={`เอา ${material?.name ?? 'รายการนี้'} ออก`}
                >
                  <Trash2 size={14} />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {rows.some((row) => Number(row.quantity) > usableOf(byId.get(Number(row.materialId)))) ? (
        <p className="text-xs text-[var(--color-danger)]">
          มีรายการที่ใส่จำนวนเกินของที่เบิกได้ — ระบบจะไม่ตัดให้จนกว่าจะแก้
        </p>
      ) : null}
    </div>
  );
}

/** ปุ่มเล็ก ๆ สำหรับเพิ่มบรรทัดว่าง ใช้ในหน้าที่อยากให้เห็นปุ่มชัด ๆ */
export function AddRowButton({ onClick, label = 'เพิ่มวัตถุดิบ' }) {
  return (
    <button type="button" className="btn btn-ghost btn-sm" onClick={onClick}>
      <Plus size={14} /> {label}
    </button>
  );
}
