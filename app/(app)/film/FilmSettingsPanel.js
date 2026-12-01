'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { LoaderCircle, Plus, Trash2 } from 'lucide-react';
import { Card } from '@/components/ui';
import { FILM_SETTING_FIELDS, ROLL_SQFT, costPerSqftOf } from '@/lib/film-pricing';
import { baht2, callApi } from './shared';

/**
 * ตั้งค่าต้นทุนของธุรกิจฟิล์ม: ตัวแปรต้นทุนแฝง · รุ่นฟิล์ม (ต้นทุน/ม้วน + ราคาตลาด) · แบรนด์คู่แข่ง
 * เปลี่ยนแล้วมีผลกับการคำนวณครั้งต่อไป ใบประเมินที่บันทึกไว้ไม่เปลี่ยนตาม
 */
export default function FilmSettingsPanel({ company, products, settings, brands }) {
  return (
    <div className="space-y-5">
      <CostSettings company={company} settings={settings} />
      <Products company={company} products={products} />
      <Brands company={company} brands={brands} />
    </div>
  );
}

function CostSettings({ company, settings }) {
  const router = useRouter();
  const [values, setValues] = useState(() => Object.fromEntries(FILM_SETTING_FIELDS.map(([k]) => [k, String(settings[k])])));
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      await callApi('/api/film/settings', 'PATCH', { companyId: company.id, values });
      toast.success('บันทึกตัวแปรต้นทุนแล้ว');
      router.refresh();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="ตัวแปรต้นทุนแฝงและการตั้งราคา">
      <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-4">
        {FILM_SETTING_FIELDS.map(([k, label]) => (
          <div key={k} className="field mb-0">
            <label className="label">{label}</label>
            <input type="number" step="any" min="0" className="input tnum" value={values[k]} onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))} />
          </div>
        ))}
      </div>
      <p className="hint mt-3">
        Margin คิดจากราคาขาย: ราคา = ต้นทุนสุทธิ ÷ (1 − margin − ค่าคอม) · Margin ขั้นต่ำใช้คำนวณส่วนลดงานใหญ่และพื้นที่ต่อรอง
      </p>
      <button type="button" className="btn btn-primary btn-sm mt-3" onClick={save} disabled={busy}>
        {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} บันทึกการตั้งค่า
      </button>
    </Card>
  );
}

function Products({ company, products }) {
  const router = useRouter();
  const toRow = (p) => ({
    ...p,
    costPerRoll: String(Number(p.costPerRoll)),
    rollSqft: String(Number(p.rollSqft)),
    marketPricePerSqft: p.marketPricePerSqft == null ? '' : String(Number(p.marketPricePerSqft)),
  });
  const [rows, setRows] = useState(() => products.map(toRow));
  const [newP, setNewP] = useState({ name: '', costPerRoll: '', rollSqft: String(ROLL_SQFT), marketPricePerSqft: '' });
  const edit = (id, k, v) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, [k]: v, dirty: true } : r)));

  async function save(row) {
    try {
      await callApi(`/api/film/products/${row.id}`, 'PATCH', {
        name: row.name,
        costPerRoll: row.costPerRoll,
        rollSqft: row.rollSqft,
        marketPricePerSqft: row.marketPricePerSqft,
        isActive: row.isActive,
      });
      toast.success(`บันทึก ${row.name} แล้ว`);
      setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, dirty: false } : r)));
      router.refresh();
    } catch (e) {
      toast.error(e.message);
    }
  }
  async function remove(row) {
    if (!confirm(`ลบรุ่น ${row.name}?`)) return;
    try {
      await callApi(`/api/film/products/${row.id}`, 'DELETE');
      setRows((rs) => rs.filter((r) => r.id !== row.id));
      router.refresh();
    } catch (e) {
      toast.error(e.message);
    }
  }
  async function add() {
    try {
      const { row } = await callApi('/api/film/products', 'POST', { companyId: company.id, ...newP });
      setRows((rs) => [...rs, toRow(row)]);
      setNewP({ name: '', costPerRoll: '', rollSqft: String(ROLL_SQFT), marketPricePerSqft: '' });
      router.refresh();
    } catch (e) {
      toast.error(e.message);
    }
  }

  return (
    <Card title="รุ่นฟิล์มและราคาตลาด" bodyClass="card-body p-0">
      <div className="overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>รุ่น (Technology)</th>
              <th className="text-end">ต้นทุน/ม้วน</th>
              <th className="text-end">ตร.ฟ./ม้วน</th>
              <th className="text-end">ต้นทุน/ตร.ฟ.</th>
              <th className="text-end">ราคาตลาดเฉลี่ย ฿/ตร.ฟ.</th>
              <th>ใช้งาน</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id} className={p.isActive ? '' : 'opacity-60'}>
                <td>
                  <input className="input min-w-44" value={p.name} onChange={(e) => edit(p.id, 'name', e.target.value)} />
                </td>
                <td className="text-end">
                  <input type="number" className="input tnum text-end w-28" value={p.costPerRoll} onChange={(e) => edit(p.id, 'costPerRoll', e.target.value)} />
                </td>
                <td className="text-end">
                  <input type="number" step="0.01" className="input tnum text-end w-24" value={p.rollSqft} onChange={(e) => edit(p.id, 'rollSqft', e.target.value)} />
                </td>
                <td className="text-end tnum">{baht2(costPerSqftOf(p))}</td>
                <td className="text-end">
                  <input type="number" className="input tnum text-end w-24" value={p.marketPricePerSqft} onChange={(e) => edit(p.id, 'marketPricePerSqft', e.target.value)} />
                </td>
                <td>
                  <input type="checkbox" checked={Boolean(p.isActive)} onChange={(e) => edit(p.id, 'isActive', e.target.checked)} aria-label="ใช้งาน" />
                </td>
                <td className="whitespace-nowrap text-end">
                  <button type="button" className={`btn btn-sm ${p.dirty ? 'btn-primary' : 'btn-secondary'}`} onClick={() => save(p)}>
                    บันทึก
                  </button>{' '}
                  <button type="button" className="btn btn-ghost btn-sm px-2 text-[var(--color-danger)]" onClick={() => remove(p)} aria-label="ลบ">
                    <Trash2 size={14} />
                  </button>
                </td>
              </tr>
            ))}
            <tr>
              <td>
                <input className="input min-w-44" placeholder="ชื่อรุ่นใหม่" value={newP.name} onChange={(e) => setNewP({ ...newP, name: e.target.value })} />
              </td>
              <td className="text-end">
                <input type="number" className="input tnum text-end w-28" placeholder="บาท" value={newP.costPerRoll} onChange={(e) => setNewP({ ...newP, costPerRoll: e.target.value })} />
              </td>
              <td className="text-end">
                <input type="number" className="input tnum text-end w-24" value={newP.rollSqft} onChange={(e) => setNewP({ ...newP, rollSqft: e.target.value })} />
              </td>
              <td />
              <td className="text-end">
                <input type="number" className="input tnum text-end w-24" placeholder="฿/ตร.ฟ." value={newP.marketPricePerSqft} onChange={(e) => setNewP({ ...newP, marketPricePerSqft: e.target.value })} />
              </td>
              <td />
              <td className="text-end">
                <button type="button" className="btn btn-primary btn-sm" disabled={!newP.name || !newP.costPerRoll} onClick={add}>
                  <Plus size={14} /> เพิ่ม
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function Brands({ company, brands }) {
  const router = useRouter();
  const toDraft = (b) => ({
    ...b,
    packages: b.packages.map((p) => ({ name: p.name, price: String(Number(p.price)), maxSqft: String(Number(p.maxSqft)) })),
  });
  const [rows, setRows] = useState(() => brands.map(toDraft));
  const [newName, setNewName] = useState('');

  const patch = (id, fn) => setRows((rs) => rs.map((r) => (r.id === id ? { ...fn(r), dirty: true } : r)));

  async function save(b) {
    try {
      await callApi(`/api/film/brands/${b.id}`, 'PATCH', { name: b.name, note: b.note, isActive: b.isActive, packages: b.packages });
      toast.success(`บันทึก ${b.name} แล้ว`);
      setRows((rs) => rs.map((r) => (r.id === b.id ? { ...r, dirty: false } : r)));
      router.refresh();
    } catch (e) {
      toast.error(e.message);
    }
  }
  async function remove(b) {
    if (!confirm(`ลบแบรนด์ ${b.name} พร้อมแพ็กเกจทั้งหมด?`)) return;
    try {
      await callApi(`/api/film/brands/${b.id}`, 'DELETE');
      setRows((rs) => rs.filter((r) => r.id !== b.id));
      router.refresh();
    } catch (e) {
      toast.error(e.message);
    }
  }
  async function add() {
    try {
      const { row } = await callApi('/api/film/brands', 'POST', { companyId: company.id, name: newName, packages: [] });
      setRows((rs) => [...rs, { ...row, packages: [] }]);
      setNewName('');
      router.refresh();
    } catch (e) {
      toast.error(e.message);
    }
  }

  return (
    <Card title="แบรนด์คู่แข่งและแพ็กเกจราคาเหมา">
      <div className="space-y-4">
        {rows.map((b) => (
          <div key={b.id} className={`rounded-lg border border-[var(--color-line)] p-3 ${b.isActive ? '' : 'opacity-60'}`}>
            <div className="flex flex-wrap items-end gap-2">
              <div className="field mb-0 flex-1 min-w-48">
                <label className="label">แบรนด์</label>
                <input className="input" value={b.name} onChange={(e) => patch(b.id, (r) => ({ ...r, name: e.target.value }))} />
              </div>
              <div className="field mb-0 flex-1 min-w-48">
                <label className="label">หมายเหตุ</label>
                <input className="input" value={b.note ?? ''} onChange={(e) => patch(b.id, (r) => ({ ...r, note: e.target.value }))} />
              </div>
              <label className="flex items-center gap-1.5 text-sm self-center">
                <input type="checkbox" checked={Boolean(b.isActive)} onChange={(e) => patch(b.id, (r) => ({ ...r, isActive: e.target.checked }))} /> ใช้เทียบ
              </label>
              <button type="button" className={`btn btn-sm ${b.dirty ? 'btn-primary' : 'btn-secondary'}`} onClick={() => save(b)}>
                บันทึก
              </button>
              <button type="button" className="btn btn-ghost btn-sm px-2 text-[var(--color-danger)]" onClick={() => remove(b)} aria-label="ลบแบรนด์">
                <Trash2 size={14} />
              </button>
            </div>
            <div className="mt-3 space-y-1.5">
              {b.packages.map((p, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  <input
                    className="input flex-1 min-w-36"
                    placeholder="ชื่อแพ็กเกจ"
                    value={p.name}
                    onChange={(e) => patch(b.id, (r) => ({ ...r, packages: r.packages.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) }))}
                  />
                  <input
                    type="number"
                    className="input tnum text-end w-28"
                    placeholder="ราคา"
                    value={p.price}
                    onChange={(e) => patch(b.id, (r) => ({ ...r, packages: r.packages.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)) }))}
                  />
                  <input
                    type="number"
                    className="input tnum text-end w-28"
                    placeholder="ไม่เกิน ตร.ฟ."
                    value={p.maxSqft}
                    onChange={(e) => patch(b.id, (r) => ({ ...r, packages: r.packages.map((x, j) => (j === i ? { ...x, maxSqft: e.target.value } : x)) }))}
                  />
                  <span className="text-xs text-[var(--color-ink-muted)] w-24 tnum">
                    {Number(p.maxSqft) > 0 && Number(p.price) > 0 ? `${baht2(Number(p.price) / Number(p.maxSqft))} ฿/ตร.ฟ.` : ''}
                  </span>
                  <button
                    type="button"
                    className="p-1.5 text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
                    onClick={() => patch(b.id, (r) => ({ ...r, packages: r.packages.filter((_, j) => j !== i) }))}
                    aria-label="ลบแพ็กเกจ"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => patch(b.id, (r) => ({ ...r, packages: [...r.packages, { name: '', price: '', maxSqft: '' }] }))}
              >
                <Plus size={13} /> เพิ่มแพ็กเกจ
              </button>
            </div>
          </div>
        ))}
        <div className="flex flex-wrap items-end gap-2">
          <div className="field mb-0 flex-1 min-w-48">
            <label className="label">แบรนด์คู่แข่งใหม่</label>
            <input className="input" value={newName} onChange={(e) => setNewName(e.target.value)} />
          </div>
          <button type="button" className="btn btn-primary btn-sm" disabled={!newName.trim()} onClick={add}>
            <Plus size={14} /> เพิ่มแบรนด์
          </button>
        </div>
      </div>
    </Card>
  );
}
