'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { LoaderCircle } from 'lucide-react';
import { Card, EmptyState } from '@/components/ui';
import { PROJECT_TYPES, TIER_LABEL, calculateFilm, costPerSqftOf, matchPackage } from '@/lib/film-pricing';
import { DiffBadge, agentPercent, baht, baht2, callApi, pct } from './shared';
import { agentRateLabel, agentTiers } from '@/lib/commission-tiers';

const TYPE_SHORT = { internal: 'พนักงาน', external: 'เซลภายนอก' };

/**
 * เครื่องคำนวณราคางานติดฟิล์ม — สูตรเดียวกับ FilmCal (lib/film-pricing.calculateFilm)
 *
 * คิดสดทุกครั้งที่พิมพ์ · กด "บันทึกและออกใบเสนอราคา" แล้วเซิร์ฟเวอร์คิดซ้ำ บันทึกใบประเมิน
 * (ต้นทุนของงาน) แล้วพาไปฟอร์มเอกสารขายที่เติมลูกค้า รายการ และเซลไว้ให้แล้ว
 */
export default function FilmCalculator({ company, products, settings, brands, agents, canIssue }) {
  const router = useRouter();
  const active = products.filter((p) => p.isActive);
  const [productId, setProductId] = useState(active[1]?.id ?? active[0]?.id ?? '');
  const [sqft, setSqft] = useState(200);
  const [removalOn, setRemovalOn] = useState(false);
  const [removalArea, setRemovalArea] = useState('');
  const [scaffoldOn, setScaffoldOn] = useState(false);
  const [scaffoldArea, setScaffoldArea] = useState('');
  const [transport, setTransport] = useState(String(settings.transportCost));
  const [offered, setOffered] = useState('');
  const [agentId, setAgentId] = useState('');
  const [customer, setCustomer] = useState('');
  const [projectType, setProjectType] = useState('condo');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const product = active.find((p) => p.id === productId) ?? null;
  const agent = agents.find((a) => a.id === agentId) ?? null;
  const commissionPct = agentPercent(agent);
  const removalSqft = removalOn ? (removalArea === '' ? sqft : Number(removalArea) || 0) : 0;
  const scaffoldSqft = scaffoldOn ? (scaffoldArea === '' ? sqft : Number(scaffoldArea) || 0) : 0;

  const r = useMemo(
    () =>
      calculateFilm(
        {
          sqft,
          costPerSqft: costPerSqftOf(product),
          removalSqft,
          scaffoldSqft,
          transport: Number(transport) || 0,
          marketAvgSqft: product?.marketPricePerSqft == null ? null : Number(product.marketPricePerSqft),
          offeredPrice: Number(offered) || null,
          commissionPct,
        },
        settings
      ),
    [sqft, product, removalSqft, scaffoldSqft, transport, offered, commissionPct, settings]
  );

  if (active.length === 0) {
    return <EmptyState icon="SunDim" title="ยังไม่มีรุ่นฟิล์ม" description="เพิ่มรุ่นฟิล์มและต้นทุนต่อม้วนที่แท็บตั้งค่าต้นทุน" />;
  }

  const b = r.breakdown;
  const tier = TIER_LABEL[r.tier];
  const marginTone = r.profit < 0 ? 'badge-danger' : r.marginPct < settings.minMarginPercent ? 'badge-warn' : 'badge-ok';

  async function save() {
    if (!customer.trim()) return toast.error('กรุณากรอกชื่อลูกค้า');
    setBusy(true);
    try {
      const data = await callApi('/api/film/estimates', 'POST', {
        companyId: company.id,
        productId,
        sqft,
        removalSqft,
        scaffoldSqft,
        transport,
        offeredPrice: r.offered,
        salesAgentId: agentId || null,
        customerName: customer,
        projectType,
        note,
      });
      toast.success('บันทึกใบประเมินแล้ว — กรอกรายละเอียดลูกค้าแล้วออกใบเสนอราคาได้เลย');
      router.push(canIssue ? data.next : '/film?tab=estimates');
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  const rows = [
    ['ค่าวัสดุฟิล์ม', b.material],
    [`ค่าแรงเหมา (ถึง ${baht(settings.laborBaseSqft)} ตร.ฟ.)`, b.laborBase],
    ...(b.laborExtra ? [[`ค่าแรงส่วนเกิน ${baht(Math.max(0, sqft - settings.laborBaseSqft))} ตร.ฟ. × ${baht2(settings.laborExtraRate)}`, b.laborExtra]] : []),
    ...(b.removal ? [[`ลอกฟิล์มเก่า ${baht(removalSqft)} ตร.ฟ. × ${baht2(settings.removalRate)}`, b.removal]] : []),
    ...(b.scaffold ? [[`นั่งร้าน ${baht(scaffoldSqft)} ตร.ฟ. × ${baht2(settings.scaffoldRate)}`, b.scaffold]] : []),
    ['รวมต้นทุนทางตรง', b.direct, true],
    [`เผื่อเศษฟิล์ม ${settings.wastagePercent}%`, b.wastage],
    ['ค่าเดินทาง', b.transport],
    ['อุปกรณ์สิ้นเปลือง', b.consumables],
    [`การตลาด/ส่วนกลาง ${settings.overheadPercent}%${settings.cacPerJob ? ' + CAC' : ''}`, b.overhead],
    [`ความเสี่ยงรับประกัน ${settings.warrantyRiskPercent}%`, b.warranty],
    ['รวมต้นทุนแฝง', b.hidden, true],
  ];
  const gaugePos = r.market ? Math.min(100, Math.max(0, 50 + r.market.diffPct)) : 50;

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      {/* ---------------- ซ้าย: ข้อมูลงาน ---------------- */}
      <div className="space-y-5">
        <Card title="ข้อมูลงาน">
          <div className="space-y-3">
            <div className="field mb-0">
              <label className="label">รุ่นฟิล์ม</label>
              <select className="select" value={productId} onChange={(e) => setProductId(e.target.value)}>
                {active.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} — {baht2(costPerSqftOf(p))} ฿/ตร.ฟ.
                  </option>
                ))}
              </select>
            </div>
            <div className="field mb-0">
              <label className="label">พื้นที่ติดตั้งรวม (ตร.ฟ.)</label>
              <input type="number" min="0" step="1" className="input tnum" value={sqft} onChange={(e) => setSqft(Number(e.target.value) || 0)} />
              <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--color-ink-muted)]">
                <span className={`badge ${tier.tone}`}>{tier.text}</span>
                {product ? `≈ ${((sqft * (1 + settings.wastagePercent / 100)) / (Number(product.rollSqft) || 490.83)).toFixed(2)} ม้วน (รวมเศษ)` : null}
              </p>
            </div>
            <p className="text-sm text-[var(--color-ink-muted)]">
              ค่าแรงช่าง: เหมา {baht(settings.laborBasePrice)} ฿ ถึง {baht(settings.laborBaseSqft)} ตร.ฟ. · เกินคิดเพิ่ม {baht2(settings.laborExtraRate)} ฿/ตร.ฟ. →{' '}
              <strong className="text-[var(--color-ink)]">{baht(b.labor)} ฿</strong>
            </p>
            <AddOn label={`ลอกฟิล์มเก่า (+${baht2(settings.removalRate)} ฿/ตร.ฟ.)`} on={removalOn} setOn={setRemovalOn} area={removalArea} setArea={setRemovalArea} total={sqft} />
            <AddOn label={`ที่สูง ใช้นั่งร้าน (+${baht2(settings.scaffoldRate)} ฿/ตร.ฟ.)`} on={scaffoldOn} setOn={setScaffoldOn} area={scaffoldArea} setArea={setScaffoldArea} total={sqft} />
            <div className="field mb-0">
              <label className="label">ค่าเดินทาง (บาท)</label>
              <input type="number" min="0" className="input tnum" value={transport} onChange={(e) => setTransport(e.target.value)} />
            </div>
          </div>
        </Card>

        <Card title="ราคาที่จะเสนอ">
          <div className="space-y-3">
            <div className="field mb-0">
              <label className="label">เซลผู้ขาย (ค่าคอมมิชชั่น)</label>
              <select className="select" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
                <option value="">ไม่ระบุ / ไม่มีค่าคอม</option>
                {['internal', 'external'].map((t) => (
                  <optgroup key={t} label={TYPE_SHORT[t]}>
                    {agents
                      .filter((a) => a.type === t)
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} — {agentRateLabel(a)}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
              {agent ? (
                <p className="hint">
                  ค่าคอม {commissionPct}%{agentTiers(agent) ? ' (ขั้นบันได — ตั้งราคาเผื่อขั้นสูงสุด)' : ''} ของราคาขาย = <strong>{baht(r.commission)} ฿</strong> (รวมในราคาแนะนำแล้ว · คิดจริงจากยอดก่อน VAT เมื่อลูกค้าชำระครบ)
                </p>
              ) : null}
            </div>
            <div className="field mb-0">
              <label className="label">ราคาเสนอขายจริง (ว่าง = ราคาแนะนำ {baht(r.suggested)} ฿)</label>
              <input type="number" min="0" step="100" className="input tnum" placeholder={String(r.suggested)} value={offered} onChange={(e) => setOffered(e.target.value)} />
            </div>
            {r.volumeDiscount ? (
              <button type="button" className="btn btn-secondary btn-sm w-full" onClick={() => setOffered(String(r.volumeDiscount.price))}>
                ใช้ราคาส่วนลดงานใหญ่ {baht(r.volumeDiscount.price)} ฿ (−{pct(r.volumeDiscount.pct)})
              </button>
            ) : null}
            <div className="field mb-0">
              <label className="label">ชื่อลูกค้า</label>
              <input className="input" value={customer} onChange={(e) => setCustomer(e.target.value)} />
            </div>
            <div className="field mb-0">
              <label className="label">ประเภทงาน</label>
              <select className="select" value={projectType} onChange={(e) => setProjectType(e.target.value)}>
                {Object.entries(PROJECT_TYPES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div className="field mb-0">
              <label className="label">หมายเหตุถึงลูกค้า</label>
              <textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            <button type="button" className="btn btn-primary w-full" disabled={busy || !customer.trim() || !(sqft > 0)} onClick={save}>
              {busy ? <LoaderCircle size={16} className="animate-spin" /> : null}
              {canIssue ? 'บันทึกและออกใบเสนอราคา' : 'บันทึกใบประเมิน'}
            </button>
          </div>
        </Card>
      </div>

      {/* ---------------- ขวา: ผลคำนวณ ---------------- */}
      <div className="space-y-5 min-w-0">
        <div className="grid gap-3 grid-cols-2 xl:grid-cols-4">
          <Kpi label="ต้นทุนสุทธิ" value={baht(b.netCost)} sub={r.perSqft ? `${baht2(r.perSqft.netCost)} ฿/ตร.ฟ.` : '-'} />
          <Kpi label="ราคาแนะนำ" value={baht(r.suggested)} sub={r.minimumApplied ? 'ใช้ราคาขั้นต่ำต่องาน' : `margin เป้าหมาย ${settings.targetMarginPercent}%`} />
          <Kpi label="ราคาเสนอ" value={baht(r.offered)} sub={sqft > 0 ? `${baht2(r.offered / sqft)} ฿/ตร.ฟ.` : '-'} />
          <Kpi
            label="กำไรสุทธิ"
            value={baht(r.profit)}
            sub={
              <>
                <span className={`badge ${marginTone}`}>margin {pct(r.marginPct)}</span>
                {r.commission > 0 ? ` หลังหักค่าคอม ${baht(r.commission)}` : ''}
              </>
            }
          />
        </div>

        {r.minimumApplied ? (
          <Note tone="warn">
            งานเล็กกว่า {settings.smallJobSqft} ตร.ฟ. — ราคาตามพื้นที่ได้ {baht(r.targetPrice)} ฿ ต่ำกว่าราคาขั้นต่ำต่องาน จึงเสนอที่ {baht(settings.minimumCharge)} ฿
          </Note>
        ) : null}
        {r.volumeDiscount ? (
          <Note tone="ok">
            งานใหญ่เกิน {settings.largeJobSqft} ตร.ฟ. — ต้นทุนแฝงเหลือ {baht2(r.perSqft?.hidden)} ฿/ตร.ฟ. ลดราคาได้สูงสุด {baht(r.volumeDiscount.amount)} ฿ ({pct(r.volumeDiscount.pct)}) โดยยังได้ margin ≥ {settings.minMarginPercent}%
          </Note>
        ) : null}

        <Card title="พื้นที่ต่อรอง">
          <NegotiationBar r={r} />
          <div className="overflow-x-auto mt-3">
            <table className="table">
              <tbody>
                <tr>
                  <td>
                    ราคาคุ้มทุน{r.commission > 0 ? <span className="text-[var(--color-ink-muted)]"> (รวมค่าคอม {r.commissionPct}%)</span> : null}
                  </td>
                  <td className="text-end tnum">{baht(r.breakEven)} ฿</td>
                  <td className="text-end">
                    <span className="badge badge-danger">ลดได้สูงสุด {pct(r.maxDiscountToBreakEven)}</span>
                  </td>
                </tr>
                <tr>
                  <td>ราคาต่ำสุดที่ยังได้ margin {settings.minMarginPercent}%</td>
                  <td className="text-end tnum">{baht(r.floorPrice)} ฿</td>
                  <td className="text-end">
                    <span className="badge badge-warn">ลดได้ {pct(r.maxDiscountToFloor)}</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          {r.profit < 0 ? <Note tone="danger">ราคาเสนอต่ำกว่าต้นทุน — ขาดทุน {baht(-r.profit)} ฿</Note> : null}
        </Card>

        <BrandCompare
          brands={brands.filter((x) => x.isActive)}
          sqft={sqft}
          offered={r.offered}
          productName={product?.name ?? ''}
          priceAt={(s) => calculateFilm({ sqft: s, costPerSqft: costPerSqftOf(product), transport: Number(transport) || 0 }, settings).suggested}
        />

        <Card title={`เทียบราคาตลาดเฉลี่ย (ต่อ ตร.ฟ.) — ${product?.name ?? ''}`}>
          {r.market ? (
            <>
              <div className="relative h-14 mt-2 mb-1">
                <div className="absolute inset-x-0 top-5 h-2 rounded-full bg-gradient-to-r from-emerald-300 via-slate-200 to-rose-300" />
                <div className="absolute top-3 h-6 w-px bg-[var(--color-ink-muted)]" style={{ left: '50%' }} />
                <div className="absolute top-3.5 h-5 w-5 -translate-x-1/2 rounded-full border-2 border-white bg-[var(--color-brand)] shadow" style={{ left: `${gaugePos}%` }} />
                <span className="absolute bottom-0 left-0 text-[0.6875rem] text-[var(--color-ink-muted)]">ถูกกว่าตลาด −50%</span>
                <span className="absolute bottom-0 left-1/2 -translate-x-1/2 text-[0.6875rem] text-[var(--color-ink-muted)]">ราคาตลาด</span>
                <span className="absolute bottom-0 right-0 text-[0.6875rem] text-[var(--color-ink-muted)]">+50% แพงกว่าตลาด</span>
              </div>
              <div className="overflow-x-auto">
                <table className="table">
                  <thead>
                    <tr>
                      <th />
                      <th className="text-end">฿/ตร.ฟ.</th>
                      <th className="text-end">ทั้งงาน</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>ราคาเฉลี่ยตลาด</td>
                      <td className="text-end tnum">{baht(r.market.avgSqft)}</td>
                      <td className="text-end tnum">{baht(r.market.total)}</td>
                    </tr>
                    <tr>
                      <td>ราคาที่เสนอ</td>
                      <td className="text-end tnum">{baht(r.market.offeredSqft)}</td>
                      <td className="text-end tnum">{baht(r.offered)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p className="hint mt-2">
                ราคาเสนอ{r.market.diffPct > 0 ? 'สูงกว่า' : 'ต่ำกว่า'}ตลาด {pct(Math.abs(r.market.diffPct))}
                {r.market.diffPct > 10 ? ' — ควรชูจุดเด่นด้านคุณภาพ/การรับประกัน' : ''}
              </p>
            </>
          ) : (
            <p className="text-sm text-[var(--color-ink-muted)]">ยังไม่มีราคาตลาดของรุ่นนี้ — เพิ่มได้ที่แท็บตั้งค่าต้นทุน</p>
          )}
        </Card>

        <Card title="รายละเอียดต้นทุน" bodyClass="card-body p-0">
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>รายการ</th>
                  <th className="text-end">บาท</th>
                  <th className="text-end">% ของต้นทุน</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(([label, v, sub]) => (
                  <tr key={label} className={sub ? 'font-medium bg-[var(--color-surface-muted,transparent)]' : ''}>
                    <td>{label}</td>
                    <td className="text-end tnum">{baht2(v)}</td>
                    <td className="text-end tnum">{b.netCost > 0 ? pct((v / b.netCost) * 100) : '-'}</td>
                  </tr>
                ))}
                <tr className="font-semibold">
                  <td>ต้นทุนสุทธิรวม</td>
                  <td className="text-end tnum">{baht2(b.netCost)}</td>
                  <td className="text-end tnum">100%</td>
                </tr>
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </div>
  );
}

function Kpi({ label, value, sub }) {
  return (
    <div className="card">
      <div className="card-body py-3">
        <p className="text-xs text-[var(--color-ink-muted)]">{label}</p>
        <p className="text-xl font-semibold tnum">{value}</p>
        <p className="text-xs text-[var(--color-ink-muted)] mt-0.5">{sub}</p>
      </div>
    </div>
  );
}

function Note({ tone, children }) {
  const cls = {
    warn: 'bg-[var(--color-warn-soft)] text-[var(--color-warn)]',
    ok: 'bg-[var(--color-ok-soft)] text-[var(--color-ok)]',
    danger: 'bg-[var(--color-danger-soft)] text-[var(--color-danger)]',
  }[tone];
  return <p className={`rounded-lg px-3 py-2 text-sm mt-3 ${cls}`}>{children}</p>;
}

/** แถบ: ต้นทุน | margin ขั้นต่ำ | ส่วนที่ต่อรองได้ เทียบกับราคาเสนอ */
function NegotiationBar({ r }) {
  const max = Math.max(r.offered, r.floorPrice, r.breakEven, 1);
  const w = (n) => `${(Math.max(0, n) / max) * 100}%`;
  const costW = Math.min(r.breakEven, r.offered);
  const floorW = Math.min(r.floorPrice, r.offered) - costW;
  const roomW = r.offered - Math.max(r.floorPrice, r.breakEven);
  return (
    <>
      <div className="flex h-5 overflow-hidden rounded-md bg-[var(--color-line)]">
        <div style={{ width: w(costW), background: '#c9ced6' }} title="ต้นทุน" />
        <div style={{ width: w(floorW), background: '#f2c66d' }} title="margin ขั้นต่ำ" />
        <div style={{ width: w(roomW), background: '#4fb37a' }} title="ต่อรองได้" />
      </div>
      <p className="mt-2 flex flex-wrap gap-3 text-xs text-[var(--color-ink-muted)]">
        <span>
          <span style={{ color: '#9aa1ab' }}>■</span> ต้นทุน
        </span>
        <span>
          <span style={{ color: '#c99a2e' }}>■</span> margin ขั้นต่ำ
        </span>
        <span>
          <span style={{ color: '#2f8f58' }}>■</span> ต่อรองได้ {baht(Math.max(0, roomW))} ฿
        </span>
      </p>
    </>
  );
}

/** งานเสริมที่คิดตามพื้นที่ (ลอกฟิล์ม / นั่งร้าน): ช่องพื้นที่ว่าง = ทั้งงาน */
function AddOn({ label, on, setOn, area, setArea, total }) {
  return (
    <div className="field mb-0">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} /> {label}
      </label>
      {on ? (
        <input
          type="number"
          min="0"
          className="input tnum mt-1"
          value={area}
          placeholder={`ทั้งงาน ${total} ตร.ฟ. (หรือใส่เฉพาะส่วน)`}
          onChange={(e) => setArea(e.target.value)}
        />
      ) : null}
    </div>
  );
}

function BrandCompare({ brands, sqft, offered, productName, priceAt }) {
  const [openId, setOpenId] = useState(brands[0]?.id ?? null);
  const open = brands.find((b) => b.id === openId);
  const current = open ? matchPackage(open.packages, sqft) : null;
  if (!brands.length) return null;

  return (
    <Card title={`เทียบแพ็กเกจคู่แข่ง — งาน ${baht(sqft)} ตร.ฟ.`}>
      <div className="overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>แบรนด์</th>
              <th>แพ็กเกจที่ลูกค้าต้องซื้อ</th>
              <th className="text-end">ราคาคู่แข่ง</th>
              <th className="text-end">฿/ตร.ฟ. จริง</th>
              <th className="text-end">ราคาเรา vs คู่แข่ง</th>
            </tr>
          </thead>
          <tbody>
            {brands.map((b) => {
              const m = matchPackage(b.packages, sqft);
              return (
                <tr
                  key={b.id}
                  onClick={() => setOpenId(b.id)}
                  className={`cursor-pointer ${b.id === openId ? 'bg-[var(--color-brand-soft)]' : ''}`}
                >
                  <td className="font-medium">{b.name}</td>
                  <td>
                    {m ? (m.estimated ? <span className="text-[var(--color-ink-muted)]">เกินแพ็กเกจใหญ่สุด (ประมาณการ)</span> : `${m.pkg.name} (≤ ${baht(m.pkg.maxSqft)})`) : '-'}
                  </td>
                  <td className="text-end tnum">{m ? baht(m.price) : '-'}</td>
                  <td className="text-end tnum">{m && sqft > 0 ? baht2(m.price / sqft) : '-'}</td>
                  <td className="text-end">{m ? <DiffBadge ours={offered} theirs={m.price} /> : '-'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="hint mt-2">
        ราคาเรา {baht(offered)} ฿ ({productName}) · เขียว = ถูกกว่าคู่แข่ง · แดง = แพงกว่า · คลิกแบรนด์เพื่อดูแพ็กเกจ
      </p>

      {open ? (
        <div className="overflow-x-auto mt-3">
          <table className="table">
            <thead>
              <tr>
                <th>แพ็กเกจ {open.name}</th>
                <th className="text-end">พื้นที่ไม่เกิน</th>
                <th className="text-end">ราคา</th>
                <th className="text-end">฿/ตร.ฟ.</th>
                <th className="text-end">ราคาเราที่พื้นที่เท่ากัน</th>
                <th className="text-end">ส่วนต่าง</th>
              </tr>
            </thead>
            <tbody>
              {open.packages.map((p) => {
                const ours = priceAt(Number(p.maxSqft));
                const hit = current && !current.estimated && current.pkg.id === p.id;
                return (
                  <tr key={p.id} className={hit ? 'bg-[var(--color-warn-soft)] font-semibold' : ''}>
                    <td>
                      {p.name}
                      {hit ? ' ← งานนี้' : ''}
                    </td>
                    <td className="text-end tnum">{baht(p.maxSqft)} ตร.ฟ.</td>
                    <td className="text-end tnum">{baht(p.price)}</td>
                    <td className="text-end tnum">{baht2(Number(p.price) / Number(p.maxSqft))}</td>
                    <td className="text-end tnum">{baht(ours)}</td>
                    <td className="text-end">
                      <DiffBadge ours={ours} theirs={Number(p.price)} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {open.note ? <p className="hint mt-2">{open.note}</p> : null}
        </div>
      ) : null}
    </Card>
  );
}
