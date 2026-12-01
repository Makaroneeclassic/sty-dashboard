'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { Plus, Trash2 } from 'lucide-react';
import { Card, EmptyState } from '@/components/ui';
import { OWN_BRAND, calculateFilm, costPerSqftOf, matchPackage } from '@/lib/film-pricing';
import { DiffBadge, baht, baht2, callApi, pct } from './shared';

// ลำดับสีคงที่ — แบรนด์เราช่องแรกเสมอ
const COLORS = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#4a3aa7', '#e34948'];

/**
 * แพ็กเกจราคาเหมาของเรา เทียบต้นทุน/กำไร (ที่พื้นที่เต็มแพ็กเกจ) และเทียบแพ็กเกจคู่แข่ง
 */
export default function FilmPackages({ company, products, settings, brands, packages, canManage }) {
  const router = useRouter();
  const [rows, setRows] = useState(() => packages.map((p) => ({ ...p, maxSqft: Number(p.maxSqft), price: Number(p.price) })));
  const [commMode, setCommMode] = useState('');
  const [newRow, setNewRow] = useState({ name: '', maxSqft: '', productId: products[1]?.id ?? products[0]?.id ?? '', price: '' });
  const activeBrands = brands.filter((b) => b.isActive);

  const internalPct = Number(company.commissionInternalPercent ?? 3);
  const externalPct = Number(company.commissionExternalPercent ?? 10);
  const commissionPct = commMode === 'internal' ? internalPct : commMode === 'external' ? externalPct : 0;
  const calcAt = (productId, sqft, price) => {
    const p = products.find((x) => x.id === productId);
    return calculateFilm(
      { sqft, costPerSqft: costPerSqftOf(p), transport: settings.transportCost, offeredPrice: price, commissionPct },
      settings
    );
  };

  const analysis = useMemo(
    () =>
      rows.map((row) => {
        const r = calcAt(row.productId, row.maxSqft, row.price);
        const comps = activeBrands.map((b) => {
          const m = matchPackage(b.packages, row.maxSqft);
          return m ? { brand: b, ...m, diffPct: ((row.price - m.price) / m.price) * 100 } : null;
        });
        const valid = comps.filter(Boolean);
        const avg = valid.length ? valid.reduce((s, c) => s + c.price, 0) / valid.length : null;
        const cheaperThan = valid.filter((c) => row.price < c.price).length;
        return { row, r, comps, avg, cheaperThan, nComps: valid.length };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, brands, settings, products, commissionPct]
  );

  const edit = (id, k, v) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, [k]: v, dirty: true } : r)));

  async function save(row) {
    try {
      await callApi(`/api/film/packages/${row.id}`, 'PATCH', {
        name: row.name,
        maxSqft: row.maxSqft,
        productId: row.productId,
        price: row.price,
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
    if (!confirm(`ลบแพ็กเกจ ${row.name}?`)) return;
    try {
      await callApi(`/api/film/packages/${row.id}`, 'DELETE');
      setRows((rs) => rs.filter((r) => r.id !== row.id));
      router.refresh();
    } catch (e) {
      toast.error(e.message);
    }
  }
  async function add() {
    try {
      const { row } = await callApi('/api/film/packages', 'POST', { companyId: company.id, ...newRow });
      setRows((rs) => [...rs, { ...row, maxSqft: Number(row.maxSqft), price: Number(row.price) }].sort((a, b) => a.maxSqft - b.maxSqft));
      setNewRow((n) => ({ ...n, name: '', maxSqft: '', price: '' }));
      router.refresh();
    } catch (e) {
      toast.error(e.message);
    }
  }

  const series = [
    {
      name: OWN_BRAND,
      color: COLORS[0],
      steps: rows.filter((r) => r.isActive).map((r) => ({ maxSqft: r.maxSqft, price: r.price })).sort((a, b) => a.maxSqft - b.maxSqft),
    },
    ...activeBrands.slice(0, COLORS.length - 1).map((b, i) => ({
      name: b.name,
      color: COLORS[i + 1],
      steps: b.packages.map((p) => ({ maxSqft: Number(p.maxSqft), price: Number(p.price) })),
    })),
  ];

  const active = analysis.filter((a) => a.row.isActive);
  const avgMargin = active.length ? active.reduce((s, a) => s + a.r.marginPct, 0) / active.length : 0;
  const lowMargin = active.filter((a) => a.r.marginPct < settings.minMarginPercent).length;
  const cheapest = active.filter((a) => a.nComps > 0 && a.cheaperThan === a.nComps).length;

  if (rows.length === 0 && !canManage) {
    return <EmptyState icon="Package" title="ยังไม่มีแพ็กเกจ" description="ผู้ดูแลเพิ่มแพ็กเกจได้ที่หน้านี้" />;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm">คิดกำไรแบบมีค่าคอม:</span>
        <select className="select" style={{ width: 'auto' }} value={commMode} onChange={(e) => setCommMode(e.target.value)}>
          <option value="">ไม่มีค่าคอม (ขายตรง)</option>
          <option value="internal">เซลภายใน ({internalPct}%)</option>
          <option value="external">เซลภายนอก ({externalPct}%)</option>
        </select>
      </div>

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <Tile label="แพ็กเกจที่เปิดขาย" value={active.length} sub={`เทียบกับ ${activeBrands.length} แบรนด์คู่แข่ง`} />
        <Tile label="Margin เฉลี่ย (เต็มแพ็กเกจ)" value={pct(avgMargin)} sub={`เป้าหมาย ${settings.targetMarginPercent}%`} />
        <Tile label="ถูกกว่าคู่แข่งทุกเจ้า" value={`${cheapest} / ${active.length}`} sub="แพ็กเกจ" />
        <Tile label="Margin ต่ำกว่าขั้นต่ำ" value={lowMargin} sub={`ขั้นต่ำ ${settings.minMarginPercent}%`} danger={lowMargin > 0} />
      </div>

      {series.some((s) => s.steps.length) ? (
        <Card title="ราคาแพ็กเกจเทียบพื้นที่ — ทุกแบรนด์">
          <PriceChart series={series} />
          <p className="hint mt-1">แต่ละขั้นคือราคาแพ็กเกจที่ครอบคลุมพื้นที่นั้น · เส้นต่ำกว่า = ถูกกว่า · ชี้เมาส์เพื่อดูราคาทุกแบรนด์ที่พื้นที่เดียวกัน</p>
        </Card>
      ) : null}

      <Card title="วิเคราะห์ต้นทุนและกำไร (คิดที่พื้นที่เต็มแพ็กเกจ)" bodyClass="card-body p-0">
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>แพ็กเกจ</th>
                <th className="text-end">ไม่เกิน ตร.ฟ.</th>
                <th>รุ่นฟิล์ม</th>
                <th className="text-end">ราคาขาย</th>
                <th className="text-end">฿/ตร.ฟ.</th>
                <th className="text-end">ต้นทุนสุทธิ</th>
                <th className="text-end">ค่าคอม</th>
                <th className="text-end">กำไร</th>
                <th className="text-end">Margin</th>
                <th className="text-end">ราคาแนะนำ</th>
                <th>เปิดขาย</th>
                {canManage ? <th /> : null}
              </tr>
            </thead>
            <tbody>
              {analysis.map(({ row, r }) => (
                <tr key={row.id} className={row.isActive ? '' : 'opacity-60'}>
                  <td>
                    {canManage ? <input className="input min-w-28" value={row.name} onChange={(e) => edit(row.id, 'name', e.target.value)} /> : row.name}
                  </td>
                  <td className="text-end">
                    {canManage ? (
                      <input type="number" className="input tnum text-end w-24" value={row.maxSqft} onChange={(e) => edit(row.id, 'maxSqft', Number(e.target.value) || 0)} />
                    ) : (
                      baht(row.maxSqft)
                    )}
                  </td>
                  <td>
                    {canManage ? (
                      <select className="select min-w-40" value={row.productId ?? ''} onChange={(e) => edit(row.id, 'productId', e.target.value || null)}>
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      products.find((p) => p.id === row.productId)?.name ?? '-'
                    )}
                  </td>
                  <td className="text-end">
                    {canManage ? (
                      <input type="number" step="100" className="input tnum text-end w-28" value={row.price} onChange={(e) => edit(row.id, 'price', Number(e.target.value) || 0)} />
                    ) : (
                      baht(row.price)
                    )}
                  </td>
                  <td className="text-end tnum">{row.maxSqft > 0 ? baht2(row.price / row.maxSqft) : '-'}</td>
                  <td className="text-end tnum">{baht(r.breakdown.netCost)}</td>
                  <td className="text-end tnum">{r.commission ? baht(r.commission) : '-'}</td>
                  <td className="text-end tnum">{baht(r.profit)}</td>
                  <td className="text-end">
                    <span className={`badge ${r.profit < 0 ? 'badge-danger' : r.marginPct < settings.minMarginPercent ? 'badge-warn' : 'badge-ok'}`}>{pct(r.marginPct)}</span>
                  </td>
                  <td className="text-end">
                    {canManage ? (
                      <button type="button" className="btn btn-ghost btn-sm tnum" title="ใช้ราคาแนะนำ" onClick={() => edit(row.id, 'price', r.suggested)}>
                        {baht(r.suggested)}
                      </button>
                    ) : (
                      baht(r.suggested)
                    )}
                  </td>
                  <td>
                    <input type="checkbox" disabled={!canManage} checked={Boolean(row.isActive)} onChange={(e) => edit(row.id, 'isActive', e.target.checked)} aria-label="เปิดขาย" />
                  </td>
                  {canManage ? (
                    <td className="whitespace-nowrap text-end">
                      <button type="button" className={`btn btn-sm ${row.dirty ? 'btn-primary' : 'btn-secondary'}`} onClick={() => save(row)}>
                        บันทึก
                      </button>{' '}
                      <button type="button" className="btn btn-ghost btn-sm px-2 text-[var(--color-danger)]" onClick={() => remove(row)} aria-label="ลบ">
                        <Trash2 size={14} />
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))}
              {canManage ? (
                <tr>
                  <td>
                    <input className="input min-w-28" placeholder="แพ็กเกจใหม่" value={newRow.name} onChange={(e) => setNewRow({ ...newRow, name: e.target.value })} />
                  </td>
                  <td className="text-end">
                    <input type="number" className="input tnum text-end w-24" placeholder="ตร.ฟ." value={newRow.maxSqft} onChange={(e) => setNewRow({ ...newRow, maxSqft: e.target.value })} />
                  </td>
                  <td>
                    <select className="select min-w-40" value={newRow.productId} onChange={(e) => setNewRow({ ...newRow, productId: e.target.value })}>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="text-end">
                    <input type="number" className="input tnum text-end w-28" placeholder="ราคา" value={newRow.price} onChange={(e) => setNewRow({ ...newRow, price: e.target.value })} />
                  </td>
                  <td colSpan={6} className="text-xs text-[var(--color-ink-muted)]">
                    {Number(newRow.maxSqft) > 0 ? `ราคาแนะนำ ${baht(calcAt(newRow.productId, Number(newRow.maxSqft), null).suggested)} ฿` : null}
                  </td>
                  <td colSpan={2} className="text-end">
                    <button type="button" className="btn btn-primary btn-sm" disabled={!newRow.name || !newRow.maxSqft || !newRow.price} onClick={add}>
                      <Plus size={14} /> เพิ่ม
                    </button>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <p className="hint px-4 py-3">
          ต้นทุนคิดกรณีลูกค้าใช้พื้นที่เต็มแพ็กเกจ (ต้นทุนสูงสุด) · ไม่รวมลอกฟิล์ม/นั่งร้าน · ค่าเดินทาง {baht(settings.transportCost)} ฿
        </p>
      </Card>

      {active.length > 0 && activeBrands.length > 0 ? (
        <Card title="เทียบราคาคู่แข่ง — ลูกค้าพื้นที่เท่ากันต้องจ่ายเจ้าอื่นเท่าไร" bodyClass="card-body p-0">
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>แพ็กเกจ {OWN_BRAND}</th>
                  <th className="text-end">ราคาเรา</th>
                  {activeBrands.map((b) => (
                    <th key={b.id} className="text-end">
                      {b.name}
                    </th>
                  ))}
                  <th className="text-end">เฉลี่ยคู่แข่ง</th>
                  <th>ตำแหน่งราคา</th>
                </tr>
              </thead>
              <tbody>
                {active.map((a) => (
                  <tr key={a.row.id}>
                    <td>
                      <strong>{a.row.name}</strong> <span className="text-[var(--color-ink-muted)]">≤ {baht(a.row.maxSqft)}</span>
                    </td>
                    <td className="text-end tnum font-semibold">{baht(a.row.price)}</td>
                    {a.comps.map((c, i) => (
                      <td key={activeBrands[i].id} className="text-end">
                        {c ? (
                          <>
                            <div className="tnum">
                              {baht(c.price)}
                              {c.estimated ? <span className="text-[var(--color-ink-muted)]">*</span> : null}
                            </div>
                            <div className="text-[0.6875rem] text-[var(--color-ink-muted)]">{c.estimated ? 'เกินแพ็กเกจ (ประมาณ)' : c.pkg.name}</div>
                            <DiffBadge ours={a.row.price} theirs={c.price} />
                          </>
                        ) : (
                          '-'
                        )}
                      </td>
                    ))}
                    <td className="text-end">
                      <div className="tnum">{a.avg ? baht(a.avg) : '-'}</div>
                      {a.avg ? <DiffBadge ours={a.row.price} theirs={a.avg} /> : null}
                    </td>
                    <td>
                      {a.nComps === 0 ? (
                        '-'
                      ) : a.cheaperThan === a.nComps ? (
                        <span className="badge badge-ok">ถูกที่สุด</span>
                      ) : a.cheaperThan === 0 ? (
                        <span className="badge badge-danger">แพงที่สุด</span>
                      ) : (
                        <span className="badge badge-info">
                          ถูกกว่า {a.cheaperThan}/{a.nComps} เจ้า
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="hint px-4 py-3">* ประมาณจากเรท ฿/ตร.ฟ. ของแพ็กเกจใหญ่สุด · แบรนด์คู่แข่งจัดการได้ที่แท็บตั้งค่าต้นทุน</p>
        </Card>
      ) : null}
    </div>
  );
}

function Tile({ label, value, sub, danger }) {
  return (
    <div className="card">
      <div className="card-body py-3">
        <p className="text-xs text-[var(--color-ink-muted)]">{label}</p>
        <p className={`text-xl font-semibold tnum ${danger ? 'text-[var(--color-danger)]' : ''}`}>{value}</p>
        <p className="text-xs text-[var(--color-ink-muted)] mt-0.5">{sub}</p>
      </div>
    </div>
  );
}

const W = 760;
const H = 340;
const PAD = { l: 64, r: 150, t: 16, b: 40 };
const stepAt = (s, x) => [...s.steps].sort((a, b) => a.maxSqft - b.maxSqft).find((p) => p.maxSqft >= x) ?? null;

/** กราฟขั้นบันได ราคาแพ็กเกจ × พื้นที่ ของทุกแบรนด์ (ย้ายมาจาก FilmCal) */
function PriceChart({ series }) {
  const [hoverX, setHoverX] = useState(null);
  const all = series.flatMap((s) => s.steps);
  if (!all.length) return null;

  const maxX = Math.max(...all.map((p) => p.maxSqft)) * 1.05;
  const maxY = Math.max(...all.map((p) => p.price)) * 1.1;
  const x = (v) => PAD.l + (v / maxX) * (W - PAD.l - PAD.r);
  const y = (v) => H - PAD.b - (v / maxY) * (H - PAD.t - PAD.b);
  const yStep = maxY > 20000 ? 5000 : 2500;
  const yTicks = Array.from({ length: Math.floor(maxY / yStep) + 1 }, (_, i) => i * yStep);
  const xStep = maxX > 400 ? 100 : 50;
  const xTicks = Array.from({ length: Math.floor(maxX / xStep) + 1 }, (_, i) => i * xStep);

  const path = (s) => {
    const steps = [...s.steps].sort((a, b) => a.maxSqft - b.maxSqft);
    let d = `M${x(0)},${y(steps[0].price)}`;
    steps.forEach((p, i) => {
      if (i > 0) d += `V${y(p.price)}`;
      d += `H${x(p.maxSqft)}`;
    });
    return d;
  };

  const labels = series
    .filter((s) => s.steps.length)
    .map((s) => {
      const sorted = [...s.steps].sort((a, b) => a.maxSqft - b.maxSqft);
      const last = sorted[sorted.length - 1];
      return { s, lx: x(last.maxSqft), ly: y(last.price) };
    })
    .sort((a, b) => a.ly - b.ly);
  for (let i = 1; i < labels.length; i++) if (labels[i].ly - labels[i - 1].ly < 16) labels[i].ly = labels[i - 1].ly + 16;

  function onMove(e) {
    const box = e.currentTarget.ownerSVGElement.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    const v = ((px - PAD.l) / (W - PAD.l - PAD.r)) * maxX;
    setHoverX(v > 0 && v <= maxX ? Math.round(v) : null);
  }

  return (
    <div>
      <div className="flex flex-wrap gap-3 text-sm mb-2">
        {series.map((s) => (
          <span key={s.name} className="inline-flex items-center gap-1.5">
            <span className="inline-block h-[3px] w-3.5 rounded" style={{ background: s.color }} />
            {s.name}
          </span>
        ))}
      </div>
      <div className="relative overflow-x-auto">
        <svg viewBox={`0 0 ${W} ${H}`} className="block w-full h-auto min-w-[36rem]" role="img" aria-label="ราคาแพ็กเกจเทียบพื้นที่ แยกตามแบรนด์">
          {yTicks.map((t) => (
            <g key={t}>
              <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} stroke="var(--color-line)" strokeWidth={1} />
              <text x={PAD.l - 8} y={y(t) + 4} textAnchor="end" fontSize={11} fill="var(--color-ink-muted)">
                {baht(t)}
              </text>
            </g>
          ))}
          {xTicks.map((t) => (
            <text key={t} x={x(t)} y={H - PAD.b + 16} textAnchor="middle" fontSize={11} fill="var(--color-ink-muted)">
              {t}
            </text>
          ))}
          <text x={(PAD.l + W - PAD.r) / 2} y={H - 6} textAnchor="middle" fontSize={12} fill="var(--color-ink-muted)">
            พื้นที่ (ตร.ฟ.)
          </text>
          {series.map((s, si) =>
            s.steps.length > 0 ? (
              <g key={s.name}>
                <path d={path(s)} fill="none" stroke={s.color} strokeWidth={si === 0 ? 3 : 2} strokeLinejoin="round" />
                {s.steps.map((p) => (
                  <circle key={p.maxSqft} cx={x(p.maxSqft)} cy={y(p.price)} r={4.5} fill={s.color} stroke="var(--color-surface)" strokeWidth={2} />
                ))}
              </g>
            ) : null
          )}
          {labels.map(({ s, lx, ly }) => (
            <text key={s.name} x={lx + 10} y={ly + 4} fontSize={12} fill="var(--color-ink)">
              {s.name}
            </text>
          ))}
          {hoverX !== null ? <line x1={x(hoverX)} x2={x(hoverX)} y1={PAD.t} y2={H - PAD.b} stroke="var(--color-ink-muted)" strokeDasharray="3 3" /> : null}
          <rect x={PAD.l} y={PAD.t} width={W - PAD.l - PAD.r} height={H - PAD.t - PAD.b} fill="transparent" onMouseMove={onMove} onMouseLeave={() => setHoverX(null)} />
        </svg>
        {hoverX !== null ? (
          <div
            className="pointer-events-none absolute top-2 min-w-48 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-xs shadow"
            style={{ left: `${(x(hoverX) / W) * 100}%`, transform: `translateX(${hoverX > maxX / 2 ? 'calc(-100% - 12px)' : '12px'})` }}
          >
            <div className="font-bold mb-1">{hoverX} ตร.ฟ.</div>
            {series.map((s) => {
              const p = stepAt(s, hoverX);
              return (
                <div key={s.name} className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-2 w-2 rounded-full" style={{ background: s.color }} />
                    {s.name}
                  </span>
                  <strong className="tnum">{p ? baht(p.price) : '—'}</strong>
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
    </div>
  );
}
